'use strict';
// 帳號、登入、儲存與 API。Cloudflare（worker.js）與 Node（server.js）共用。
// q(sql, ...參數) 執行一句 SQL 並回傳資料列陣列。
const crypto = require('node:crypto');
const { Market, Game, GameError, STOCKS } = require('./public/game.js');

const SESSION_MS = 30 * 864e5, SAVE_MS = 15000, IDLE_MS = 6e5, PRICES_MS = 72e6;
// 站長贈送的現金。每個 id 只發一次；找不到該暱稱就先不發，下次啟動再試。
// revoked：收回。已發出的扣回一次（已花掉的話現金會變負數），還沒發的就不再發
const GIFTS = [
  { id: '2027-01-02-1', nick: 'cy_', cash: 40000 },
  { id: '2027-01-02-2', nick: 'cy_', cash: 40000 }, // 合計 80,000
  { id: '2027-01-02-3', nick: '蟑螂大仙', cash: 80000, revoked: true },
  { id: '2027-01-02-4', nick: 'cy_', cash: 100000, revoked: true }
];
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => e ? no(e) : ok(k)));

async function hash(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + (await scrypt(pw, salt)).toString('hex');
}
async function verify(pw, stored) {
  const a = Buffer.from(await hash(pw, stored.split(':')[0])), b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function credentials(b) {
  const account = String(b.account ?? '').trim().toLowerCase(), password = String(b.password ?? '');
  if (!/^[a-z0-9_.@-]{4,60}$/.test(account)) throw new GameError('帳號需為 4 到 60 個英文字母、數字或 _ . @ -');
  if (password.length < 8 || password.length > 128) throw new GameError('密碼需為 8 到 128 個字元');
  return { account, password };
}

// 新玩家的市場從證交所最近收盤價出發；抓不到就用內建參考價
async function closingPrices() {
  try {
    const r = await fetch('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const want = new Set(STOCKS.map(s => s.code)), out = {};
    for (const x of await r.json()) { const p = Number(x.ClosingPrice); if (want.has(x.Code) && p > 0) out[x.Code] = p; }
    console.log(`已載入 ${Object.keys(out).length}/${STOCKS.length} 檔證交所收盤價`);
    return out;
  } catch (e) { console.log('無法取得證交所收盤價，改用內建參考價：', e.message); return null; }
}

async function createBackend(q) {
  q('CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, account TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, data TEXT)');
  q('CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL, expires INTEGER NOT NULL)');
  q('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  q('CREATE TABLE IF NOT EXISTS markets(user INTEGER PRIMARY KEY, v TEXT NOT NULL)');
  q('DELETE FROM sessions WHERE expires<?', Date.now());

  const getKv = k => { const [r] = q('SELECT v FROM kv WHERE k=?', k); return r && JSON.parse(r.v); };
  const setKv = (k, v) => q('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v));
  const putMarket = (id, json) => q('INSERT INTO markets VALUES(?,?) ON CONFLICT(user) DO UPDATE SET v=excluded.v', id, json);

  let prices = getKv('prices');
  if (!prices || Date.now() - prices.at > PRICES_MS) {
    prices = { at: Date.now(), bases: await closingPrices() || prices?.bases || null };
    setKv('prices', prices);
  }

  const game = new Game(q('SELECT data FROM users WHERE data IS NOT NULL').map(r => JSON.parse(r.data)));
  const save = u => q('UPDATE users SET data=? WHERE id=?', JSON.stringify(u), u.id);

  // 舊版所有玩家共用一個市場：各複製一份，持股價格才不會跳動
  const legacy = getKv('market');
  if (legacy) {
    const m = new Market({ ...legacy, last: Date.now() }, prices.bases), json = JSON.stringify(m);
    for (const u of game.users.values()) { putMarket(u.id, json); game.settle(u, m); save(u); }
    q("DELETE FROM kv WHERE k='market'");
  }

  for (const g of GIFTS) {
    const u = [...game.users.values()].find(x => x.nick === g.nick);
    const given = getKv('gift:' + g.id), key = (g.revoked ? 'giftback:' : 'gift:') + g.id, cash = g.revoked ? -g.cash : g.cash;
    if (!u || getKv(key) || (g.revoked && !given)) continue;
    u.cash += cash; u.worth += cash; save(u); setKv(key, Date.now());
  }

  // 只把正在玩的玩家的市場放在記憶體，閒置 10 分鐘後存檔移除
  const live = new Map();
  function marketOf(u, page) {
    let e = live.get(u.id);
    if (!e) {
      const [row] = q('SELECT v FROM markets WHERE user=?', u.id);
      e = { u, m: new Market(row && JSON.parse(row.v), prices.bases), savedAt: 0 };
      live.set(u.id, e);
      if (game.cashOut(u, e.m, Date.now())) persist(e);
      for (const x of live.values()) if (Date.now() - x.m.last > IDLE_MS && x !== e) { persist(x); live.delete(x.u.id); }
    }
    let traded = false;
    e.m.advance(Date.now(), page, at => { if (game.runAuto(u, e.m, at)) traded = true; });
    if (traded) persist(e);
    return e;
  }
  function persist(e) { game.settle(e.u, e.m); putMarket(e.u.id, JSON.stringify(e.m)); save(e.u); e.savedAt = Date.now(); }
  const saveAll = () => { for (const e of live.values()) persist(e); };
  const dummy = await hash('dummy-password');

  const hits = new Map();
  function limit(key, max, ms) {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, h] of hits) if (h.until < now) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.until < now) hits.set(key, h = { n: 0, until: now + ms });
    if (++h.n > max) throw new GameError('嘗試次數過多，請稍後再試');
  }

  async function route(r, out) {
    const t = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(r.cookie || '')?.[1];
    const s = t && q('SELECT user FROM sessions WHERE token=? AND expires>?', sha(t), Date.now())[0];
    const user = s && game.users.get(s.user);
    const setCookie = (v, age) => { out.cookie = `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${r.https ? '; Secure' : ''}`; };
    const startSession = id => {
      const token = crypto.randomBytes(32).toString('hex');
      q('INSERT INTO sessions VALUES(?,?,?)', sha(token), id, Date.now() + SESSION_MS);
      setCookie(token, SESSION_MS / 1000);
    };
    let body = {};
    if (r.method === 'POST') {
      if (!/^application\/json/.test(r.type || '') || r.body.length > 4096) throw new GameError('資料格式錯誤');
      try { body = JSON.parse(r.body) || {}; } catch { throw new GameError('資料格式錯誤'); }
    }
    switch (r.method + ' ' + r.path) {
      case 'POST /api/register': {
        const { account, password } = credentials(body);
        limit('reg:' + r.ip, 20, 36e5);
        const pass = await hash(password);
        if (q('SELECT id FROM users WHERE account=?', account).length) throw new GameError('這個帳號已經註冊過，請直接登入');
        const [{ id }] = q('INSERT INTO users(account, pass) VALUES(?,?) RETURNING id', account, pass);
        save(game.addPlayer(id)); startSession(id);
        return { ok: true };
      }
      case 'POST /api/login': {
        const { account, password } = credentials(body);
        limit('login:' + account, 10, 9e5); limit('loginip:' + r.ip, 60, 9e5);
        const [row] = q('SELECT id, pass FROM users WHERE account=?', account);
        const good = await verify(password, row ? row.pass : dummy);
        if (!row || !good) throw new GameError('帳號或密碼錯誤');
        hits.delete('login:' + account); startSession(row.id);
        return { ok: true };
      }
    }
    if (!user) { out.status = 401; return { error: '請先登入' }; }
    const page = /^[a-z0-9]{8,40}$/.exec(r.query.get('page') || '')?.[0];
    switch (r.method + ' ' + r.path) {
      case 'POST /api/logout': q('DELETE FROM sessions WHERE token=?', sha(t)); setCookie('', 0); return { ok: true };
      case 'GET /api/state': {
        const e = marketOf(user, page), v = game.view(user, e.m, r.query.get('code'));
        if (Date.now() - e.savedAt > SAVE_MS && !e.m.paused) persist(e);
        return v;
      }
      case 'POST /api/speed': { const e = marketOf(user, page); e.m.control(body); persist(e); return { ok: true }; }
      case 'POST /api/nick': game.setNick(user, body.nick); save(user); return { ok: true };
      case 'POST /api/auto': { const e = marketOf(user, page); game.setAuto(user, body); persist(e); return { ok: true }; }
      // 成交時一併存市場，避免重啟後價格退回成交之前
      case 'POST /api/order': { const e = marketOf(user, page), tr = game.order(user, e.m, body, Date.now()); persist(e); return tr; }
    }
    out.status = 404; return { error: '找不到' };
  }

  // r: { method, path, query, type, body, cookie, ip, https }；回傳 { status, cookie?, json }
  async function handle(r) {
    const out = { status: 200 };
    try { out.json = JSON.stringify(await route(r, out)); }
    catch (e) {
      const known = e instanceof GameError; if (!known) console.error(e);
      out.status = known ? 400 : 500; out.json = JSON.stringify({ error: known ? e.message : '伺服器發生錯誤' });
    }
    return out;
  }
  return { handle, saveAll };
}
module.exports = { createBackend };
