// 遊戲引擎：市場模擬 + 下單規則。伺服器與試玩版共用，不含任何網路或儲存邏輯。
(function (root) {
  const START_CASH = 1000000, TICK_MS = 3000, TICKS_PER_CANDLE = 20, TICKS_PER_DAY = 200, CANDLES = 90;
  const SPEEDS = [1, 2, 3, 5, 10, 20], MAX_GAP = 15000, MAX_AWAY = 864e5, MAX_TICKS = 1500, MIN_DAYS = 3, NEWS_MS = 75000, EFFECT_TICKS = 40;
  const NEWS_ROUND = 2; // 加 1 就會清空所有玩家已顯示的消息（各清一次，不影響股價）
  const LIMIT = 0.1;

  // 知名上市公司與 ETF，資料在 stocks.js（由 tools/update-stocks.js 產生）
  const SRC = typeof module !== 'undefined' ? require('./stocks.js') : root.TG_STOCKS;
  const STOCKS = SRC.list, N = STOCKS.length;
  const BUILD = '8c5273cb59', VERSION = SRC.date + '/' + N + '/' + BUILD; // BUILD 由 npm run stamp 產生
  const IDX = new Map(STOCKS.map((s, i) => [s.code, i])), BY = Object.fromEntries(STOCKS.map(s => [s.code, s]));
  const FUNDS = ['ETF', 'ETN', 'REITs'], CALM = [...FUNDS, '特別股'];
  const isFund = s => FUNDS.includes(s.sector);
  const SECTORS = [...new Set(STOCKS.map(s => s.sector))];

  const NEWS = typeof module !== 'undefined' ? require('./news.js') : root.TG_NEWS;

  const tickSize = (p, fund) => fund ? (p < 50 ? 0.01 : 0.05) : p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const snap = (p, fund, f = Math.round) => { const t = tickSize(p, fund); return Math.max(0.01, Math.round(f(Math.round(p / t * 1e6) / 1e6) * t * 100) / 100); };
  // 可重現的亂數：同一個市場、同一條序列、同一個時刻永遠得到同一個值，所以 K 線不必儲存，要看時再重算
  const mix = h => { h = Math.imul(h ^ h >>> 16, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
  const strHash = s => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.codePointAt(), 0x01000193); return mix(h); };
  function gaussAt(seed, stream, i) {
    const a = mix(seed[0] ^ mix(stream ^ mix(i + 0x5bd1))), b = mix(a ^ seed[1]);
    return Math.sqrt(-2 * Math.log((a + 1) / 4294967297)) * Math.cos(b / 4294967296 * 2 * Math.PI);
  }
  const CODE_HASH = STOCKS.map(s => strHash(s.code)), SEC_HASH = SECTORS.map(s => strHash('類' + s)), ALL = '大盤', MKT_HASH = strHash(ALL);
  const SEC_OF = STOCKS.map(s => SECTORS.indexOf(s.sector)), FUND = STOCKS.map(isFund), IS_CALM = STOCKS.map(s => CALM.includes(s.sector));
  class GameError extends Error {}

  const HISTORY = CANDLES * TICKS_PER_CANDLE, SNAP_EVERY = 3 * TICKS_PER_DAY, SNAPS = HISTORY / SNAP_EVERY + 1;

  // 每檔只存現價與少量定期快照；K 線由最近的快照重跑同一組亂數得出
  class Market {
    constructor(saved, bases) {
      this.speed = 1; this.paused = false; this.carry = 0; this.newsCarry = 0; this.owed = 0; this.page = ''; this.last = Date.now();
      this.t = this.t0 = 0; this.news = []; this.push = []; this.deck = [];
      this.seed = [0, 0].map(() => Math.floor(Math.random() * 4294967296));
      const start = STOCKS.map((s, i) => snap(bases?.[s.code] > 0 ? bases[s.code] : s.base, FUND[i]));
      this.base = Float64Array.from(start); this.p = Float64Array.from(start);
      this.gone = new Map(); // 已移出清單的股票與最後價格
      if (saved?.v === 2) {
        const old = new Map(saved.codes.split(',').map((c, i) => [c, i]));
        for (const [c, i] of old) if (!IDX.has(c)) this.gone.set(c, saved.p[i]);
        // 依代號對回，日後清單增減也不會錯位；新上市的從起始價開始
        const fit = a => Float64Array.from(STOCKS, (s, i) => old.has(s.code) ? a[old.get(s.code)] : start[i]);
        for (const k of ['speed', 'paused', 'carry', 'newsCarry', 'owed', 'page', 'last', 't', 't0', 'news', 'push', 'seed', 'deck', 'deckOf']) if (saved[k] !== undefined) this[k] = saved[k];
        for (const k of ['base', 'p', 'raw', 'prev']) this[k] = fit(saved[k]);
        this.snaps = saved.snaps.map(x => ({ t: x.t, p: fit(x.p) }));
      } else {
        if (saved) { // 舊格式（32 檔）：保留現價、基準價與已玩的交易日數，從新的一個交易日接續
          for (const k of ['speed', 'paused', 'last', 'newsCarry']) if (saved[k] !== undefined) this[k] = saved[k];
          this.t = this.t0 = Math.ceil((saved.t || 0) / TICKS_PER_DAY) * TICKS_PER_DAY;
          for (const c in saved.q) if (IDX.has(c)) { const i = IDX.get(c); this.p[i] = saved.q[c].p; this.base[i] = saved.q[c].base; }
        }
        this.raw = this.p.slice(); this.prev = this.p.slice();
        this.snaps = [{ t: this.t, p: this.p.slice() }];
      }
      if (saved && saved.newsRound !== NEWS_ROUND) this.news = [];
      this.hi = new Float64Array(N); this.lo = new Float64Array(N);
      for (let i = 0; i < N; i++) this.setLimits(i);
    }
    toJSON() {
      const a = x => Array.from(x);
      return {
        v: 2, codes: STOCKS.map(s => s.code).join(), speed: this.speed, paused: this.paused, carry: this.carry, newsCarry: this.newsCarry, owed: this.owed, page: this.page, last: this.last,
        t: this.t, t0: this.t0, news: this.news, newsRound: NEWS_ROUND, push: this.push, deck: this.deck, deckOf: this.deckOf, seed: this.seed,
        base: a(this.base), p: a(this.p), raw: a(this.raw), prev: a(this.prev), snaps: this.snaps.map(x => ({ t: x.t, p: a(x.p) }))
      };
    }
    setLimits(i) { [this.hi[i], this.lo[i]] = limits(this.prev[i], FUND[i]); }
    // 依玩家選的速度推進。page 是網頁開啟期間不變的代號：同一頁回來，代表只是放在背景，補上整段時間；
    // 換了一頁（關閉後重開）則空檔完全不計，市場等於停著
    // onTick(時間) 在每次價格變動後呼叫，供自動交易檢查
    advance(now, page, onTick) {
      const open = !!page && page === this.page, gap = Math.min(Math.max(now - this.last, 0), open ? MAX_AWAY : page ? 0 : MAX_GAP);
      if (page) { if (!open) this.owed = 0; this.page = page; }
      this.last = now;
      if (this.paused) return;
      this.owed += gap;
      // 離開很久時分多次補完，避免一次佔用太久
      for (let budget = MAX_TICKS; this.owed > 0 && budget > 0;) {
        // 消息依真實時間每 75 秒一則，不受倍速影響；暫停與離線不計
        const step = Math.min(this.owed, NEWS_MS - this.newsCarry);
        this.owed -= step; this.newsCarry += step;
        if (this.newsCarry >= NEWS_MS) { this.newsCarry = 0; this.publish(now - this.owed); }
        this.carry += step * this.speed;
        while (this.carry >= TICK_MS) { this.carry -= TICK_MS; this.tick(); budget--; onTick?.(now - this.owed); }
      }
    }
    publish(now) {
      // 像洗牌一樣抽：全部出現過一輪才會重複，也避免連續兩則同一主題
      if (!this.deck.length || this.deckOf !== NEWS.length) { this.deck = NEWS.map((_, i) => i); this.deckOf = NEWS.length; } // 消息有增減就重新洗牌
      const topic = i => NEWS[i].hits.map(h => h[0]).join('、');
      const fresh = this.deck.filter(i => topic(i) !== this.news[0]?.sector), pool = fresh.length ? fresh : this.deck;
      // 真實新聞則數少，約每四則安排一則，不然很久才會遇到
      const real = pool.filter(i => NEWS[i].real), from = real.length && Math.random() < 0.25 ? real : pool;
      const id = from[Math.floor(Math.random() * from.length)], { text, hits } = NEWS[id];
      this.deck = this.deck.filter(i => i !== id);
      // 消息不一定準：實際影響介於「小幅反向」到「完全反映」
      const size = (0.015 + Math.random() * 0.025) * (Math.random() * 1.3 - 0.3);
      this.push = this.push.filter(n => n.to > this.t - HISTORY - SNAP_EVERY * 2); // 重算 K 線仍需要的才保留
      const len = EFFECT_TICKS * this.speed; // 影響約持續真實時間 2 分鐘，任何倍速都來得及看
      for (const [sector, dir] of hits) this.push.push({ sector, d: dir * size * (sector === ALL ? 0.5 : 1) / len, from: this.t, to: this.t + len });
      this.news.unshift({ at: now, sector: topic(id), text, to: this.t + len });
      this.news.length = Math.min(this.news.length, 12);
    }
    control({ speed, paused }) {
      if (speed !== undefined && !SPEEDS.includes(speed)) throw new GameError('沒有這個速度');
      if (paused !== undefined && typeof paused !== 'boolean') throw new GameError('資料格式錯誤');
      if (speed !== undefined) { this.owed *= this.speed / speed; this.stretch(speed / this.speed); this.speed = speed; } // 還沒補完的行情維持原本的長度
      if (paused !== undefined) this.paused = paused;
    }
    // 換速度時，把還沒發揮完的影響改成新速度下相同的真實時間；總幅度不變，已走過的部分不動
    stretch(k) {
      if (k === 1) return;
      const end = to => this.t + Math.max(1, Math.round((to - this.t) * k));
      for (const n of [...this.push]) if (n.to > this.t) {
        const to = end(n.to), d = n.d * (n.to - this.t) / (to - this.t);
        if (n.from === this.t) { n.to = to; n.d = d; } else { n.to = this.t; this.push.push({ sector: n.sector, d, from: this.t, to }); }
      }
      for (const n of this.news) if (n.to > this.t) n.to = end(n.to);
    }
    // 第 i 個時刻，某類股與大盤的共同漲跌
    common(sec, i) { return gaussAt(this.seed, SEC_HASH[sec], i) * 0.0007 + this.pushed(SECTORS[sec], i); }
    market(i) { return gaussAt(this.seed, MKT_HASH, i) * 0.0006 + this.pushed(ALL, i); }
    pushed(sector, i) {
      let r = 0;
      for (const n of this.push) if (n.sector === sector && i >= n.from && i < n.to) r += n.d;
      return r;
    }
    drift(k, i, raw, mkt, sec) {
      const own = gaussAt(this.seed, CODE_HASH[k], i);
      return (IS_CALM[k] ? mkt * 0.5 + own * 0.0004 : mkt + sec + own * 0.0011) + Math.log(this.base[k] / raw) * 0.00005;
    }
    tick() {
      const i = this.t, { p, raw, prev, hi, lo } = this;
      if (i % TICKS_PER_DAY === 0) {
        if (i % SNAP_EVERY === 0 && i > this.snaps[this.snaps.length - 1].t) {
          this.snaps.push({ t: i, p: p.slice() });
          if (this.snaps.length > SNAPS) this.snaps.shift();
        }
        for (let k = 0; k < N; k++) { prev[k] = raw[k] = p[k]; this.setLimits(k); }
      }
      const mkt = this.market(i), sec = SECTORS.map((_, s) => this.common(s, i));
      for (let k = 0; k < N; k++) {
        raw[k] = Math.min(hi[k], Math.max(lo[k], raw[k] * Math.exp(this.drift(k, i, raw[k], mkt, sec[SEC_OF[k]]))));
        p[k] = Math.min(hi[k], Math.max(lo[k], snap(raw[k], FUND[k])));
      }
      this.t++;
    }
    // 單一股票的 K 線與今日開高低，由快照重算
    detail(code) {
      const k = IDX.get(code), fund = FUND[k], end = this.t;
      const first = (Math.ceil(end / TICKS_PER_CANDLE) - CANDLES) * TICKS_PER_CANDLE;
      const from = Math.max(first, this.t0);
      const s = this.snaps.findLast(x => x.t <= from) || this.snaps[0];
      const out = first < this.t0 ? this.before(k, (this.t0 - first) / TICKS_PER_CANDLE) : [];
      let p = s.p[k], raw = p, hi, lo, o = p, h = p, l = p;
      for (let i = s.t; i < end; i++) {
        const day = i % TICKS_PER_DAY === 0;
        if (day) { raw = p; [hi, lo] = limits(p, fund); }
        const mkt = this.market(i), sec = IS_CALM[k] ? 0 : this.common(SEC_OF[k], i);
        raw = Math.min(hi, Math.max(lo, raw * Math.exp(this.drift(k, i, raw, mkt, sec))));
        p = Math.min(hi, Math.max(lo, snap(raw, fund)));
        if (day) o = h = l = p;
        h = Math.max(h, p); l = Math.min(l, p);
        if (i < from) continue;
        if (i % TICKS_PER_CANDLE === 0) out.push([p, p, p, p]);
        const c = out[out.length - 1];
        c[1] = Math.max(c[1], p); c[2] = Math.min(c[2], p); c[3] = p;
      }
      return { ohl: [o, h, l], candles: out };
    }
    // 開局之前的走勢：倒推 count 根，等比例縮放讓最後一根剛好接上開局價
    before(k, count) {
      const path = []; let v = 1;
      for (let i = this.t0 - HISTORY; i < this.t0; i++) {
        const mkt = gaussAt(this.seed, MKT_HASH, i) * 0.0006, own = gaussAt(this.seed, CODE_HASH[k], i);
        v *= Math.exp(IS_CALM[k] ? mkt * 0.5 + own * 0.0004 : mkt + gaussAt(this.seed, SEC_HASH[SEC_OF[k]], i) * 0.0007 + own * 0.0011);
        path.push(v);
      }
      const r = this.snaps[0].p[k] / v, out = [];
      for (let i = HISTORY - count * TICKS_PER_CANDLE; i < HISTORY; i += TICKS_PER_CANDLE) {
        const c = path.slice(i, i + TICKS_PER_CANDLE).map(x => snap(x * r, FUND[k]));
        out.push([c[0], Math.max(...c), Math.min(...c), c[c.length - 1]]);
      }
      return out;
    }
    price(code) { return this.p[IDX.get(code)]; }
  }
  const limits = (prev, fund) => [snap(prev * (1 + LIMIT), fund, Math.floor), snap(prev * (1 - LIMIT), fund, Math.ceil)];

  const nickKey = n => n.normalize('NFKC').toLowerCase();

  // 每位玩家有自己的市場 m；u.worth 是最近一次結算的總資產，供排行榜使用
  class Game {
    constructor(users = []) { this.users = new Map(users.map(u => [u.id, u])); }
    addPlayer(id) {
      const u = { id, nick: null, cash: START_CASH, pos: {}, trades: [], worth: START_CASH };
      this.users.set(id, u); return u;
    }
    setNick(u, raw) {
      if (u.nick) throw new GameError('暱稱已設定，無法更改');
      const nick = String(raw ?? '').normalize('NFKC').trim();
      if (!/^[\p{L}\p{N}_]{2,12}$/u.test(nick)) throw new GameError('暱稱需為 2 到 12 個中英文字、數字或底線');
      for (const o of this.users.values()) if (o.nick && nickKey(o.nick) === nickKey(nick)) throw new GameError('這個暱稱已經有人使用');
      u.nick = nick;
    }
    // 持股若已移出清單，以最後價格折現。回傳是否有變動
    cashOut(u, m, now) {
      let changed = false;
      for (const code in u.auto) if (!IDX.has(code)) { delete u.auto[code]; changed = true; }
      for (const code of Object.keys(u.pos)) {
        if (IDX.has(code)) continue;
        const { q, cost } = u.pos[code], price = m.gone.get(code) ?? cost / q, net = Math.round(price * q);
        u.cash += net; delete u.pos[code]; changed = true;
        u.trades.unshift({ at: now, code, side: 'out', qty: q, price, net, pnl: net - cost });
      }
      u.trades.length = Math.min(u.trades.length, 100);
      return changed;
    }
    // 自動交易：每檔股票各自設定 { on, buy: { price, qty } | null, sell: 同左, next }
    // next 是下一步：剛買進就等賣出，剛賣出就等買進，兩者皆可時為空，避免價格停在低點時一直買
    setAuto(u, { code, on, buy, sell }) {
      if (!u.nick) throw new GameError('請先設定暱稱');
      if (typeof code !== 'string' || !IDX.has(code)) throw new GameError('找不到這檔股票');
      u.auto ||= {};
      if (on !== true) { if (u.auto[code]) u.auto[code].on = false; return; }
      const rule = (r, name) => {
        if (r == null) return null;
        if (typeof r.price !== 'number' || !(r.price > 0 && r.price <= 1e6)) throw new GameError(name + '價格需大於 0');
        if (!Number.isSafeInteger(r.qty) || r.qty < 1 || r.qty > 1e8) throw new GameError(name + '股數需為正整數');
        return { price: r.price, qty: r.qty };
      };
      buy = rule(buy, '買進'); sell = rule(sell, '賣出');
      if (!buy && !sell) throw new GameError('請至少設定買進或賣出其中一項');
      if (buy && sell && buy.price >= sell.price) throw new GameError('賣出價格要高於買進價格');
      u.auto[code] = { on: true, buy, sell, next: '' };
    }
    // 檢查一次所有自動交易，回傳是否有成交。現金或持股不足時，成交能買或能賣的數量
    runAuto(u, m, now) {
      let traded = false;
      for (const code in u.auto) {
        const a = u.auto[code];
        if (!a.on || !IDX.has(code)) continue;
        const price = m.price(code), have = u.pos[code]?.q || 0;
        if (a.next === 'sell' && !have) a.next = ''; // 玩家已自己賣光，重新等待買進
        let side = '', qty = 0;
        if (a.buy && a.next !== 'sell' && price <= a.buy.price) {
          side = 'buy'; qty = Math.min(a.buy.qty, Math.max(0, Math.floor(u.cash / price)));
          while (qty > 0 && Math.round(price * qty) > u.cash) qty--;
        } else if (a.sell && a.next !== 'buy' && price >= a.sell.price) { side = 'sell'; qty = Math.min(a.sell.qty, have); }
        if (!qty) continue;
        this.order(u, m, { code, side, qty }, now).auto = true; traded = true;
        if (a.buy && a.sell) a.next = side === 'buy' ? 'sell' : 'buy'; else a.on = false; // 只設一邊時，成交一次就結束
      }
      return traded;
    }
    settle(u, m) {
      let v = u.cash;
      for (const c in u.pos) v += Math.round(u.pos[c].q * m.price(c));
      u.days = m.t / TICKS_PER_DAY; // 玩過的交易日數，暫停與離線不計
      return u.worth = v;
    }
    order(u, m, { code, side, qty }, now) {
      if (!u.nick) throw new GameError('請先設定暱稱');
      if (typeof code !== 'string' || !IDX.has(code)) throw new GameError('找不到這檔股票');
      if (side !== 'buy' && side !== 'sell') throw new GameError('委託方向錯誤');
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1e8) throw new GameError('股數需為正整數');
      const price = m.price(code), net = Math.round(price * qty);
      const pos = u.pos[code] || { q: 0, cost: 0 };
      let pnl = null;
      if (side === 'buy') {
        if (net > u.cash) throw new GameError('現金不足');
        u.cash -= net; pos.q += qty; pos.cost += net; u.pos[code] = pos;
      } else {
        if (qty > pos.q) throw new GameError('持股不足');
        const cost = Math.round(pos.cost * qty / pos.q);
        pnl = net - cost; u.cash += net; pos.q -= qty; pos.cost -= cost;
        if (!pos.q) delete u.pos[code];
      }
      const trade = { at: now, code, side, qty, price, net, pnl };
      u.trades.unshift(trade); u.trades.length = Math.min(u.trades.length, 100);
      this.settle(u, m);
      return trade;
    }
    view(u, m, code) {
      this.settle(u, m);
      const all = [...this.users.values()].filter(x => x.nick);
      // 依 value 由高到低排名，同分同名次
      const rankBy = (list, value) => {
        const rows = list.map(x => ({ nick: x.nick, me: x === u, days: Math.floor(x.days || 0), value: value(x) })).sort((p, q) => q.value - p.value);
        rows.forEach((r, i) => { r.rank = i && r.value === rows[i - 1].value ? rows[i - 1].rank : i + 1; });
        return rows;
      };
      const total = rankBy(all, x => x.worth ?? START_CASH);
      const daily = rankBy(all.filter(x => x.days >= MIN_DAYS), x => Math.round((x.worth - START_CASH) / x.days));
      const mine = rows => rows.find(r => r.me)?.rank || 0;
      return {
        me: { nick: u.nick, cash: u.cash, pos: u.pos, trades: u.trades, auto: u.auto || {}, worth: u.worth, days: u.days, rank: mine(total), dailyRank: mine(daily) },
        speed: m.speed, paused: m.paused, behind: !m.paused && m.owed > 0,
        players: all.length, board: total.slice(0, 100), dailyPlayers: daily.length, dailyBoard: daily.slice(0, 100), news: m.news.filter(n => n.to > m.t), // 只給還在影響股價的
        version: VERSION, p: Array.from(m.p), prev: Array.from(m.prev), // 依 STOCKS 順序
        ...(IDX.has(code) ? { code, ...m.detail(code) } : { candles: [] })
      };
    }
  }
  const api = { START_CASH, TICK_MS, SPEEDS, MIN_DAYS, STOCKS, IDX, BY, SECTORS, VERSION, NEWS, ALL, isFund, Market, Game, GameError, snap, tickSize };
  if (typeof module !== 'undefined') module.exports = api; else root.TG = api;
})(globalThis);
