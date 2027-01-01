'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const { Market, Game, GameError, STOCKS, TICK_MS } = require('./public/game.js');
const scrypt = promisify(crypto.scrypt);

const PORT = process.env.PORT || 3000;
const IP_HEADER = (process.env.CLIENT_IP_HEADER || '').toLowerCase();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, account TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, data TEXT);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
const sql = {
  acct: db.prepare('SELECT id, pass FROM users WHERE account=?'),
  add: db.prepare('INSERT INTO users(account, pass) VALUES(?,?)'),
  save: db.prepare('UPDATE users SET data=? WHERE id=?'),
  newS: db.prepare('INSERT INTO sessions VALUES(?,?,?)'),
  getS: db.prepare('SELECT user FROM sessions WHERE token=? AND expires>?'),
  delS: db.prepare('DELETE FROM sessions WHERE token=?'),
  getKv: db.prepare('SELECT v FROM kv WHERE k=?'),
  setKv: db.prepare('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
};
const SESSION_MS = 30 * 864e5;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const save = u => sql.save.run(JSON.stringify(u), u.id);

// 首次建立市場時抓一次證交所每日收盤價；失敗就用內建參考價
async function closingPrices() {
  try {
    const r = await fetch('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const want = new Set(STOCKS.map(s => s.code)), out = {};
    for (const x of await r.json()) { const p = Number(x.ClosingPrice); if (want.has(x.Code) && p > 0) out[x.Code] = p; }
    console.log(`已載入 ${Object.keys(out).length}/${STOCKS.length} 檔證交所收盤價`);
    return out;
  } catch (e) { console.log('無法取得證交所收盤價，改用內建參考價：', e.message); return null; }
}

async function hash(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + (await scrypt(pw, salt, 32)).toString('hex');
}
async function verify(pw, stored) {
  const a = Buffer.from(await hash(pw, stored.split(':')[0])), b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(); let h = hits.get(key);
  if (!h || h.until < now) hits.set(key, h = { n: 0, until: now + ms });
  if (++h.n > max) throw new GameError('嘗試次數過多，請稍後再試');
}
setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (h.until < now) hits.delete(k);
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
}, 6e5).unref();

function credentials(b) {
  const account = String(b.account ?? '').trim().toLowerCase(), password = String(b.password ?? '');
  if (!/^[a-z0-9_.@-]{4,60}$/.test(account)) throw new GameError('帳號需為 4 到 60 個英文字母、數字或 _ . @ -');
  if (password.length < 8 || password.length > 128) throw new GameError('密碼需為 8 到 128 個字元');
  return { account, password };
}
function readBody(req) {
  return new Promise((ok, no) => {
    let s = '', n = 0;
    req.on('data', d => { n += d.length; if (n > 4096) { no(new GameError('資料過大')); req.destroy(); } else s += d; });
    req.on('end', () => {
      try { const b = JSON.parse(s || '{}'); ok(b && typeof b === 'object' ? b : {}); } catch { no(new GameError('資料格式錯誤')); }
    });
    req.on('error', no);
  });
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const FILES = new Map(fs.readdirSync(path.join(__dirname, 'public'))
  .map(f => ['/' + f, { body: fs.readFileSync(path.join(__dirname, 'public', f)), type: TYPES[path.extname(f)] + '; charset=utf-8' }]));
FILES.set('/', FILES.get('/index.html'));
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin'
};

async function main() {
  const savedMarket = sql.getKv.get('market');
  const market = savedMarket ? new Market(JSON.parse(savedMarket.v)) : new Market(null, await closingPrices());
  const saveMarket = () => sql.setKv.run('market', JSON.stringify(market));
  saveMarket();
  const game = new Game(market, db.prepare('SELECT data FROM users WHERE data IS NOT NULL').all().map(r => JSON.parse(r.data)));
  setInterval(() => market.tick(Date.now()), TICK_MS);
  setInterval(saveMarket, 30000);

  const cookie = (req, v, age) => `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}` +
    (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
  const tokenOf = req => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  // 部分主機（如 Render）會在 X-Forwarded-For 最後加上自己的位址，可用 CLIENT_IP_HEADER 指定真正來源
  const ipOf = req => (IP_HEADER && req.headers[IP_HEADER]) || (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;
  function startSession(req, res, id) {
    const t = crypto.randomBytes(32).toString('hex');
    sql.newS.run(sha(t), id, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', cookie(req, t, SESSION_MS / 1000));
  }
  const dummy = await hash('dummy-password');

  async function api(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    const t = tokenOf(req), s = t && sql.getS.get(sha(t), Date.now());
    const user = s && game.users.get(s.user);
    if (req.method === 'POST' && !/^application\/json/.test(req.headers['content-type'] || '')) throw new GameError('資料格式錯誤');
    if (route === 'POST /api/register') {
      const { account, password } = credentials(await readBody(req));
      limit('reg:' + ipOf(req), 20, 36e5);
      const pass = await hash(password);
      if (sql.acct.get(account)) throw new GameError('這個帳號已經註冊過，請直接登入');
      const id = Number(sql.add.run(account, pass).lastInsertRowid);
      save(game.addPlayer(id)); startSession(req, res, id);
      return { ok: true };
    }
    if (route === 'POST /api/login') {
      const { account, password } = credentials(await readBody(req));
      limit('login:' + account, 10, 9e5); limit('loginip:' + ipOf(req), 60, 9e5);
      const row = sql.acct.get(account), good = await verify(password, row ? row.pass : dummy);
      if (!row || !good) throw new GameError('帳號或密碼錯誤');
      hits.delete('login:' + account);
      startSession(req, res, row.id);
      return { ok: true };
    }
    if (!user) { res.statusCode = 401; return { error: '請先登入' }; }
    if (route === 'POST /api/logout') { sql.delS.run(sha(t)); res.setHeader('Set-Cookie', cookie(req, '', 0)); return { ok: true }; }
    if (route === 'GET /api/state') return game.view(user, url.searchParams.get('code'));
    if (route === 'POST /api/nick') { game.setNick(user, (await readBody(req)).nick); save(user); return { ok: true }; }
    if (route === 'POST /api/order') { const tr = game.order(user, await readBody(req), Date.now()); save(user); return tr; }
    res.statusCode = 404; return { error: '找不到' };
  }

  const server = http.createServer(async (req, res) => {
    for (const k in SECURITY) res.setHeader(k, SECURITY[k]);
    try {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith('/api/')) {
        const f = FILES.get(url.pathname);
        if (!f) { res.statusCode = 404; return res.end('404'); }
        res.setHeader('Content-Type', f.type); res.setHeader('Cache-Control', 'no-cache');
        return res.end(f.body);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
      const out = await api(req, res, url);
      res.end(JSON.stringify(out));
    } catch (e) {
      if (!(e instanceof GameError)) console.error(e);
      if (!res.headersSent) { res.statusCode = e instanceof GameError ? 400 : 500; res.end(JSON.stringify({ error: e instanceof GameError ? e.message : '伺服器發生錯誤' })); }
    }
  });
  server.listen(PORT, () => console.log(`台股練功房已啟動：http://localhost:${PORT}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { saveMarket(); db.close(); process.exit(0); });
}
main();
