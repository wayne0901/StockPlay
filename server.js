'use strict';
// Node 版：自行架設或本機開發用。
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createBackend } = require('./backend.js');

const PORT = process.env.PORT || 3000;
// 部分主機（如 Render）會在 X-Forwarded-For 最後加上自己的位址，可用 CLIENT_IP_HEADER 指定真正來源
const IP_HEADER = (process.env.CLIENT_IP_HEADER || '').toLowerCase();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'), PUBLIC = path.join(__dirname, 'public');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));
db.exec('PRAGMA journal_mode=WAL');
const stmts = new Map();
const q = (sql, ...args) => {
  if (!stmts.has(sql)) stmts.set(sql, db.prepare(sql));
  return stmts.get(sql).all(...args);
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const FILES = new Map(fs.readdirSync(PUBLIC).filter(f => TYPES[path.extname(f)])
  .map(f => ['/' + f, { body: fs.readFileSync(path.join(PUBLIC, f)), type: TYPES[path.extname(f)] + (f.endsWith('.png') ? '' : '; charset=utf-8') }]));
FILES.set('/', FILES.get('/index.html'));
// 與 Cloudflare 共用同一份安全標頭
const SECURITY = fs.readFileSync(path.join(PUBLIC, '_headers'), 'utf8').split('\n').slice(1).filter(Boolean)
  .map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; });

function readBody(req) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > 4096) { no(new Error('資料過大')); req.destroy(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts).toString())); req.on('error', no);
  });
}
async function main() {
  const backend = await createBackend(q);
  http.createServer(async (req, res) => {
    for (const [k, v] of SECURITY) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://x'), h = req.headers;
      if (!url.pathname.startsWith('/api/')) {
        const f = FILES.get(url.pathname);
        if (!f) { res.statusCode = 404; return res.end('404'); }
        res.setHeader('Content-Type', f.type); res.setHeader('Cache-Control', 'no-cache');
        // 聊天軟體的預覽圖需要完整網址，依目前網域補上
        if (f === FILES.get('/') && /^[\w.:-]+$/.test(h.host || '')) {
          const origin = `${h['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${h.host}`;
          return res.end(f.body.toString().replace('content="/share.png"', `content="${origin}/share.png"`));
        }
        return res.end(f.body);
      }
      const out = await backend.handle({
        method: req.method, path: url.pathname, query: url.searchParams, type: h['content-type'], body: await readBody(req), cookie: h.cookie,
        ip: (IP_HEADER && h[IP_HEADER]) || (h['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress,
        https: h['x-forwarded-proto'] === 'https'
      });
      if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
      res.writeHead(out.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(out.json);
    } catch { if (!res.headersSent) { res.statusCode = 400; res.end(); } }
  }).listen(PORT, () => console.log(`股市沙盒已啟動：http://localhost:${PORT}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { backend.saveAll(); db.close(); process.exit(0); });
}
main();
