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
export default {
  async fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (Number(req.headers.get('content-length')) > 4096) return Response.json({ error: '資料過大' }, { status: 413 });
    return env.GAME.get(env.GAME.idFromName('main'), { locationHint: 'apac' }).fetch(req);
  }
};
