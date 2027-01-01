// 遊戲引擎：市場模擬 + 下單規則。伺服器與試玩版共用，不含任何網路或儲存邏輯。
(function (root) {
  const START_CASH = 1000000, TICK_MS = 3000, TICKS_PER_CANDLE = 20, TICKS_PER_DAY = 200, CANDLES = 90;
  const SPEEDS = [1, 2, 3, 5, 10, 20], MAX_GAP = 15000, MIN_DAYS = 3, NEWS_MS = 45000;
  const FEE = 0.001425, TAX = 0.003, FUND_TAX = 0.001, LIMIT = 0.1;

  // 知名上市公司與 ETF，資料在 stocks.js（由 tools/update-stocks.js 產生）
  const SRC = typeof module !== 'undefined' ? require('./stocks.js') : root.TG_STOCKS;
  const STOCKS = SRC.list, N = STOCKS.length, VERSION = SRC.date + '/' + N;
  const IDX = new Map(STOCKS.map((s, i) => [s.code, i])), BY = Object.fromEntries(STOCKS.map(s => [s.code, s]));
  const FUNDS = ['ETF', 'ETN', 'REITs'], CALM = [...FUNDS, '特別股'];
  const isFund = s => FUNDS.includes(s.sector);
  const SECTORS = [...new Set(STOCKS.map(s => s.sector))], INDUSTRIES = SECTORS.filter(s => !CALM.includes(s));

  // 只寫產業層級的虛構消息，不對真實公司編造新聞
  const NEWS = { // 產業: [利多, 利空]；沒列出的產業用「通用」
    通用: [
      ['市場需求回溫，{s}股走強', '訂單能見度提升，{s}股獲青睞', '資金輪動進駐，{s}股走揚'],
      ['終端需求轉弱，{s}股承壓', '成本壓力升高，{s}股走弱', '獲利了結賣壓出籠，{s}股降溫']],
    半導體: [
      ['先進製程需求升溫，半導體股受矚目', '晶片報價止跌回升，半導體股買氣轉強', '車用晶片訂單增加，半導體股走高'],
      ['晶片庫存偏高，半導體股面臨調節', '設備交期延長，半導體股承壓', '終端需求放緩，半導體股賣壓浮現']],
    電腦及週邊: [
      ['AI 伺服器拉貨轉強，電腦及週邊股買氣回籠', '換機潮題材發酵，電腦及週邊股走揚', '零組件出貨暢旺，電腦及週邊股獲青睞'],
      ['消費性電子買氣平淡，電腦及週邊股觀望', '匯率波動影響毛利，電腦及週邊股轉弱', '客戶下修訂單預期，電腦及週邊股承壓']],
    通信網路: [
      ['用戶升級方案增加，通信網路股獲青睞', '避險資金進駐，通信網路股走穩揚升', '企業專網需求成長，通信網路股走高'],
      ['資費競爭加劇，通信網路股承壓', '基地台投資成本上升，通信網路股走弱', '資金轉向成長股，通信網路股降溫']],
    金融保險: [
      ['市場預期利差擴大，金融股走揚', '財富管理業務熱絡，金融股買氣升溫', '股利題材發酵，金融股獲青睞'],
      ['債市波動加大，金融股賣壓浮現', '市場預期降息，金融股走弱', '避險成本上升，金融股承壓']],
    航運: [
      ['運價指數上揚，航運股走強', '旺季出貨潮來臨，航運股買氣升溫', '旅遊需求強勁，航運股走高'],
      ['運力過剩疑慮升高，航運股轉弱', '油價走高推升成本，航運股承壓', '港口貨量下滑，航運股賣壓浮現']],
    鋼鐵: [
      ['基礎建設需求回升，鋼鐵股回溫', '原料報價調漲，鋼鐵股走揚', '資金輪動低基期類股，鋼鐵股受惠'],
      ['原物料成本上升，鋼鐵股壓力增加', '海外低價競爭加劇，鋼鐵股走弱', '房市交易降溫，鋼鐵股承壓']],
    食品: [
      ['連假採購熱絡，食品股走高', '展店效益顯現，食品股獲青睞', '資金尋求防禦標的，食品股走穩揚升'],
      ['內需成長放緩，食品股降溫', '食材成本上漲，食品股承壓', '消費信心下滑，食品股走弱']]
  };

  const tickSize = (p, fund) => fund ? (p < 50 ? 0.01 : 0.05) : p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const snap = (p, fund, f = Math.round) => { const t = tickSize(p, fund); return Math.max(0.01, +(f(+(p / t).toFixed(6)) * t).toFixed(2)); };
  // 可重現的亂數：同一個市場、同一條序列、同一個時刻永遠得到同一個值，所以 K 線不必儲存，要看時再重算
  const mix = h => { h = Math.imul(h ^ h >>> 16, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); return (h ^ h >>> 16) >>> 0; };
  const strHash = s => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.codePointAt(), 0x01000193); return mix(h); };
  function gaussAt(seed, stream, i) {
    const a = mix(seed[0] ^ mix(stream ^ mix(i + 0x5bd1))), b = mix(a ^ seed[1]);
    return Math.sqrt(-2 * Math.log((a + 1) / 4294967297)) * Math.cos(b / 4294967296 * 2 * Math.PI);
  }
  const CODE_HASH = STOCKS.map(s => strHash(s.code)), SEC_HASH = SECTORS.map(s => strHash('類' + s)), MKT_HASH = strHash('大盤');
  const SEC_OF = STOCKS.map(s => SECTORS.indexOf(s.sector)), FUND = STOCKS.map(isFund), IS_CALM = STOCKS.map(s => CALM.includes(s.sector));
  const SELL_TAX = i => FUND[i] ? FUND_TAX : TAX;
  const fee = (amount, qty) => Math.max(qty < 1000 ? 1 : 20, Math.floor(amount * FEE));
  class GameError extends Error {}

  const HISTORY = CANDLES * TICKS_PER_CANDLE, SNAP_EVERY = 3 * TICKS_PER_DAY, SNAPS = HISTORY / SNAP_EVERY + 1;

  // 每檔只存現價與少量定期快照；K 線由最近的快照重跑同一組亂數得出
  class Market {
    constructor(saved, bases) {
      this.speed = 1; this.paused = false; this.carry = 0; this.newsCarry = 0; this.last = Date.now();
      this.t = this.t0 = 0; this.news = []; this.push = [];
      this.seed = [0, 0].map(() => Math.floor(Math.random() * 4294967296));
      const start = STOCKS.map((s, i) => snap(bases?.[s.code] > 0 ? bases[s.code] : s.base, FUND[i]));
      this.base = Float64Array.from(start); this.p = Float64Array.from(start);
      this.gone = new Map(); // 已移出清單的股票與最後價格
      if (saved?.v === 2) {
        const old = new Map(saved.codes.split(',').map((c, i) => [c, i]));
        for (const [c, i] of old) if (!IDX.has(c)) this.gone.set(c, saved.p[i]);
        // 依代號對回，日後清單增減也不會錯位；新上市的從起始價開始
        const fit = a => Float64Array.from(STOCKS, (s, i) => old.has(s.code) ? a[old.get(s.code)] : start[i]);
        for (const k of ['speed', 'paused', 'carry', 'newsCarry', 'last', 't', 't0', 'news', 'push', 'seed']) this[k] = saved[k];
        for (const k of ['base', 'p', 'raw', 'prev']) this[k] = fit(saved[k]);
        this.snaps = saved.snaps.map(x => ({ t: x.t, p: fit(x.p) }));
      } else {
        if (saved) { // 舊格式（32 檔）：保留現價、基準價與已玩的交易日數，從新的一個交易日接續
          for (const k of ['speed', 'paused', 'last', 'newsCarry']) if (saved[k] !== undefined) this[k] = saved[k];
          this.news = saved.news || [];
          this.t = this.t0 = Math.ceil((saved.t || 0) / TICKS_PER_DAY) * TICKS_PER_DAY;
          for (const c in saved.q) if (IDX.has(c)) { const i = IDX.get(c); this.p[i] = saved.q[c].p; this.base[i] = saved.q[c].base; }
        }
        this.raw = this.p.slice(); this.prev = this.p.slice();
        this.snaps = [{ t: this.t, p: this.p.slice() }];
      }
      this.hi = new Float64Array(N); this.lo = new Float64Array(N);
      for (let i = 0; i < N; i++) this.setLimits(i);
    }
    toJSON() {
      const a = x => Array.from(x);
      return {
        v: 2, codes: STOCKS.map(s => s.code).join(), speed: this.speed, paused: this.paused, carry: this.carry, newsCarry: this.newsCarry, last: this.last,
        t: this.t, t0: this.t0, news: this.news, push: this.push, seed: this.seed,
        base: a(this.base), p: a(this.p), raw: a(this.raw), prev: a(this.prev), snaps: this.snaps.map(x => ({ t: x.t, p: a(x.p) }))
      };
    }
    setLimits(i) { [this.hi[i], this.lo[i]] = limits(this.prev[i], FUND[i]); }
    // 依玩家選的速度推進。超過 15 秒沒有請求視為離線，離線期間市場不動
    advance(now) {
      const real = Math.min(Math.max(now - this.last, 0), MAX_GAP);
      this.last = now;
      if (this.paused) return;
      // 消息依真實時間每 45 秒一則，不受倍速影響；暫停與離線不計
      this.newsCarry += real;
      if (this.newsCarry >= NEWS_MS) { this.newsCarry -= NEWS_MS; this.publish(now); }
      this.carry += real * this.speed;
      while (this.carry >= TICK_MS) { this.carry -= TICK_MS; this.tick(); }
    }
    publish(now) {
      const pick = a => a[Math.floor(Math.random() * a.length)];
      const sector = pick(INDUSTRIES.filter(s => s !== this.news[0]?.sector)), up = Math.random() < 0.5;
      // 消息不一定準：實際影響介於「小幅反向」到「完全反映」
      const total = (up ? 1 : -1) * (0.015 + Math.random() * 0.025) * (Math.random() * 1.3 - 0.3);
      this.push = this.push.filter(n => n.to > this.t - HISTORY - SNAP_EVERY * 2); // 重算 K 線仍需要的才保留
      this.push.push({ sector, d: total / 40, from: this.t, to: this.t + 40 });
      this.news.unshift({ at: now, sector, up, text: pick((NEWS[sector] || NEWS.通用)[up ? 0 : 1]).replace('{s}', sector) });
      this.news.length = Math.min(this.news.length, 12);
    }
    control({ speed, paused }) {
      if (speed !== undefined && !SPEEDS.includes(speed)) throw new GameError('沒有這個速度');
      if (paused !== undefined && typeof paused !== 'boolean') throw new GameError('資料格式錯誤');
      if (speed !== undefined) this.speed = speed;
      if (paused !== undefined) this.paused = paused;
    }
    // 第 i 個時刻，大盤與某類股的共同漲跌
    common(sec, i) {
      let r = gaussAt(this.seed, SEC_HASH[sec], i) * 0.0007;
      for (const n of this.push) if (i >= n.from && i < n.to && n.sector === SECTORS[sec]) r += n.d;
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
      const mkt = gaussAt(this.seed, MKT_HASH, i) * 0.0006, sec = SECTORS.map((_, s) => this.common(s, i));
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
        const mkt = gaussAt(this.seed, MKT_HASH, i) * 0.0006, sec = IS_CALM[k] ? 0 : this.common(SEC_OF[k], i);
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
    // 持股若已移出清單，以最後價格免費用折現。回傳是否有變動
    cashOut(u, m, now) {
      let changed = false;
      for (const code of Object.keys(u.pos)) {
        if (IDX.has(code)) continue;
        const { q, cost } = u.pos[code], price = m.gone.get(code) ?? cost / q, net = Math.round(price * q);
        u.cash += net; delete u.pos[code]; changed = true;
        u.trades.unshift({ at: now, code, side: 'out', qty: q, price, fee: 0, tax: 0, net, pnl: net - cost });
      }
      u.trades.length = Math.min(u.trades.length, 100);
      return changed;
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
      const price = m.price(code), amount = Math.round(price * qty), f = fee(amount, qty);
      const pos = u.pos[code] || { q: 0, cost: 0 };
      let tax = 0, net, pnl = null;
      if (side === 'buy') {
        net = amount + f;
        if (net > u.cash) throw new GameError('現金不足');
        u.cash -= net; pos.q += qty; pos.cost += net; u.pos[code] = pos;
      } else {
        if (qty > pos.q) throw new GameError('持股不足');
        tax = Math.floor(amount * SELL_TAX(IDX.get(code))); net = amount - f - tax;
        const cost = Math.round(pos.cost * qty / pos.q);
        pnl = net - cost; u.cash += net; pos.q -= qty; pos.cost -= cost;
        if (!pos.q) delete u.pos[code];
      }
      const trade = { at: now, code, side, qty, price, fee: f, tax, net, pnl };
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
        me: { nick: u.nick, cash: u.cash, pos: u.pos, trades: u.trades, worth: u.worth, days: u.days, rank: mine(total), dailyRank: mine(daily) },
        speed: m.speed, paused: m.paused,
        players: all.length, board: total.slice(0, 100), dailyPlayers: daily.length, dailyBoard: daily.slice(0, 100), news: m.news,
        left: (TICKS_PER_DAY - (m.t && (m.t - 1) % TICKS_PER_DAY + 1)) * TICK_MS / 1000,
        version: VERSION, p: Array.from(m.p), prev: Array.from(m.prev), // 依 STOCKS 順序
        ...(IDX.has(code) ? { code, ...m.detail(code) } : { candles: [] })
      };
    }
  }
  const api = { START_CASH, TICK_MS, SPEEDS, MIN_DAYS, FEE, TAX, STOCKS, IDX, BY, SECTORS, VERSION, SELL_TAX, isFund, Market, Game, GameError, fee, snap, tickSize };
  if (typeof module !== 'undefined') module.exports = api; else root.TG = api;
})(globalThis);
