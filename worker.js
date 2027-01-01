// Cloudflare 版：靜態檔案由 Cloudflare 直接提供，/api/* 交給單一 Durable Object（內建 SQLite）。
import { DurableObject } from 'cloudflare:workers';
import { createBackend } from './backend.js';

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.backend = await createBackend((sql, ...args) => ctx.storage.sql.exec(sql, ...args).toArray());
    });
  }
  async fetch(req) {
    const url = new URL(req.url), h = req.headers;
    const out = await this.backend.handle({
      method: req.method, path: url.pathname, query: url.searchParams, type: h.get('content-type'),
      body: req.method === 'POST' ? await req.text() : '', cookie: h.get('cookie'),
      ip: h.get('cf-connecting-ip') || '', https: url.protocol === 'https:'
    });
    const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    if (out.cookie) headers.set('Set-Cookie', out.cookie);
    return new Response(out.json, { status: out.status, headers });
  }
}
// 聊天軟體的預覽圖需要完整網址，依目前網域補上
async function home(req, env, url) {
  const r = await env.ASSETS.fetch(new Request(url, { method: req.method }));
  const headers = new Headers(r.headers);
  for (const k of ['etag', 'content-length']) headers.delete(k);
  const html = (await r.text()).replace('content="/share.png"', `content="${url.origin}/share.png"`);
  return new Response(req.method === 'HEAD' ? null : html, { status: r.status, headers });
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) return home(req, env, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (Number(req.headers.get('content-length')) > 4096) return Response.json({ error: '資料過大' }, { status: 413 });
    return env.GAME.get(env.GAME.idFromName('main'), { locationHint: 'apac' }).fetch(req);
  }
};
