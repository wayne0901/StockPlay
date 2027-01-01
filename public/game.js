// 遊戲引擎：市場模擬 + 下單規則。伺服器與試玩版共用，不含任何網路或儲存邏輯。
(function (root) {
  const START_CASH = 1000000, TICK_MS = 3000, TICKS_PER_CANDLE = 20, TICKS_PER_DAY = 200, CANDLES = 90;
  const SPEEDS = [1, 2, 3, 5, 10, 20], MAX_GAP = 15000, MIN_DAYS = 3, NEWS_MS = 45000;
  const FEE = 0.001425, TAX = 0.003, LIMIT = 0.1;

  // [代號, 名稱, 類股, 證交所 2026/12/31 收盤價]；伺服器首次啟動時會改抓最新收盤價
  const STOCKS = [
    ['2330', '台積電', '半導體', 2150], ['2454', '聯發科', '半導體', 3740], ['2303', '聯電', '半導體', 83],
    ['3711', '日月光投控', '半導體', 511], ['2317', '鴻海', '電子', 224.5], ['2308', '台達電', '電子', 1115],
    ['2382', '廣達', '電子', 283.5], ['3231', '緯創', '電子', 150.5], ['2357', '華碩', '電子', 801],
    ['2353', '宏碁', '電子', 31.15], ['3008', '大立光', '電子', 4355],
    ['2412', '中華電', '電信', 174.5], ['3045', '台灣大', '電信', 129], ['4904', '遠傳', '電信', 103],
    ['2881', '富邦金', '金融', 127], ['2882', '國泰金', '金融', 94.4], ['2891', '中信金', '金融', 57.9],
    ['2886', '兆豐金', '金融', 43.15], ['2884', '玉山金', '金融', 36.9],
    ['2603', '長榮', '航運', 271], ['2609', '陽明', '航運', 62.7], ['2615', '萬海', '航運', 107.5],
    ['2610', '華航', '航運', 22.1], ['2618', '長榮航', '航運', 48.8], ['2633', '台灣高鐵', '航運', 24.9],
    ['2002', '中鋼', '傳產', 17.2], ['1301', '台塑', '傳產', 58.9], ['1303', '南亞', '傳產', 181.5],
    ['1101', '台泥', '傳產', 24.25], ['2207', '和泰車', '傳產', 570],
    ['1216', '統一', '民生', 78.7], ['2912', '統一超', '民生', 207]
  ].map(([code, name, sector, base]) => ({ code, name, sector, base }));
  const BY = Object.fromEntries(STOCKS.map(s => [s.code, s]));
  const SECTORS = [...new Set(STOCKS.map(s => s.sector))];

  // 只寫類股層級的虛構消息，不對真實公司編造新聞
  const NEWS = { // 類股: [利多, 利空]
    半導體: [
      ['先進製程需求升溫，半導體股受矚目', '晶片報價止跌回升，半導體股買氣轉強', '車用晶片訂單增加，半導體股走高'],
      ['晶片庫存偏高，半導體股面臨調節', '設備交期延長，半導體股承壓', '終端需求放緩，半導體股賣壓浮現']],
    電子: [
      ['AI 伺服器拉貨轉強，電子股買氣回籠', '換機潮題材發酵，電子股走揚', '零組件出貨暢旺，電子股獲青睞'],
      ['消費性電子買氣平淡，電子股觀望', '匯率波動影響毛利，電子股轉弱', '客戶下修訂單預期，電子股承壓']],
    電信: [
      ['用戶升級方案增加，電信股獲青睞', '避險資金進駐，電信股走穩揚升', '企業專網需求成長，電信股走高'],
      ['資費競爭加劇，電信股承壓', '基地台投資成本上升，電信股走弱', '資金轉向成長股，電信股降溫']],
    金融: [
      ['市場預期利差擴大，金融股走揚', '財富管理業務熱絡，金融股買氣升溫', '股利題材發酵，金融股獲青睞'],
      ['債市波動加大，金融股賣壓浮現', '市場預期降息，金融股走弱', '避險成本上升，金融股承壓']],
    航運: [
      ['運價指數上揚，航運股走強', '旺季出貨潮來臨，航運股買氣升溫', '旅遊需求強勁，航運股走高'],
      ['運力過剩疑慮升高，航運股轉弱', '油價走高推升成本，航運股承壓', '港口貨量下滑，航運股賣壓浮現']],
    傳產: [
      ['基礎建設需求回升，傳產股回溫', '原料報價調漲，傳產股走揚', '資金輪動低基期類股，傳產股受惠'],
      ['原物料成本上升，傳產股壓力增加', '海外低價競爭加劇，傳產股走弱', '房市交易降溫，傳產股承壓']],
    民生: [
      ['連假消費熱絡，民生股走高', '展店效益顯現，民生股獲青睞', '資金尋求防禦標的，民生股走穩揚升'],
      ['內需成長放緩，民生股降溫', '食材成本上漲，民生股承壓', '消費信心下滑，民生股走弱']]
  };

  const tickSize = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const snap = (p, f = Math.round) => { const t = tickSize(p); return +(f(+(p / t).toFixed(6)) * t).toFixed(2); };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const fee = (amount, qty) => Math.max(qty < 1000 ? 1 : 20, Math.floor(amount * FEE));
  class GameError extends Error {}

  class Market {
    constructor(saved, bases) {
      this.speed = 1; this.paused = false; this.carry = 0; this.newsCarry = 0; this.last = Date.now();
      if (saved) { Object.assign(this, saved); return; }
      this.t = 0; this.news = []; this.push = []; this.q = {};
      for (const s of STOCKS) {
        const b = (bases && bases[s.code]) || s.base;
        this.q[s.code] = { raw: b, base: b, p: snap(b), prev: snap(b), o: snap(b), h: snap(b), l: snap(b), k: [] };
      }
      for (let i = 0; i < CANDLES * TICKS_PER_CANDLE; i++) this.tick(0);
      // 預跑的歷史等比例縮放，讓現價剛好等於起始參考價
      for (const x of Object.values(this.q)) {
        const r = x.base / x.raw, f = v => snap(v * r);
        x.raw = x.base; x.p = snap(x.base); x.k = x.k.map(c => c.map(f));
        x.k[x.k.length - 1][3] = x.p; x.prev = x.o = x.h = x.l = x.p;
      }
      this.t = 0; this.news = []; this.push = [];
    }
    // 依玩家選的速度推進。超過 15 秒沒有請求視為離線，離線期間市場不動
    advance(now) {
      const real = Math.min(Math.max(now - this.last, 0), MAX_GAP);
      this.last = now;
      if (this.paused) return;
      // 消息依真實時間每 45 秒一則，不受倍速影響；暫停與離線不計
      this.newsCarry += real;
      if (this.newsCarry >= NEWS_MS) { this.newsCarry -= NEWS_MS; this.publish(now); }
      this.carry += real * this.speed;
      while (this.carry >= TICK_MS) { this.carry -= TICK_MS; this.tick(now); }
    }
    publish(now) {
      const pick = a => a[Math.floor(Math.random() * a.length)];
      const sector = pick(SECTORS.filter(s => s !== this.news[0]?.sector)), up = Math.random() < 0.5;
      // 消息不一定準：實際影響介於「小幅反向」到「完全反映」
      const total = (up ? 1 : -1) * (0.015 + Math.random() * 0.025) * (Math.random() * 1.3 - 0.3);
      this.push.push({ sector, d: total / 40, left: 40 });
      this.news.unshift({ at: now, sector, up, text: pick(NEWS[sector][up ? 0 : 1]) });
      this.news.length = Math.min(this.news.length, 12);
    }
    control({ speed, paused }) {
      if (speed !== undefined && !SPEEDS.includes(speed)) throw new GameError('沒有這個速度');
      if (paused !== undefined && typeof paused !== 'boolean') throw new GameError('資料格式錯誤');
      if (speed !== undefined) this.speed = speed;
      if (paused !== undefined) this.paused = paused;
    }
    tick(now) {
      const newDay = this.t % TICKS_PER_DAY === 0, newK = this.t % TICKS_PER_CANDLE === 0;
      this.t++;
      const mkt = gauss() * 0.0006, sec = {};
      for (const s of SECTORS) sec[s] = gauss() * 0.0007;
      for (const n of this.push) { sec[n.sector] += n.d; n.left--; }
      this.push = this.push.filter(n => n.left > 0);
      for (const s of STOCKS) {
        const x = this.q[s.code];
        if (newDay) { x.prev = x.p; x.raw = x.p; }
        const r = mkt + sec[s.sector] + gauss() * 0.0011 + Math.log(x.base / x.raw) * 0.00005;
        const hi = snap(x.prev * (1 + LIMIT), Math.floor), lo = snap(x.prev * (1 - LIMIT), Math.ceil);
        x.raw = Math.min(hi, Math.max(lo, x.raw * Math.exp(r)));
        x.p = Math.min(hi, Math.max(lo, snap(x.raw)));
        if (newDay) x.o = x.h = x.l = x.p;
        x.h = Math.max(x.h, x.p); x.l = Math.min(x.l, x.p);
        if (newK || !x.k.length) { x.k.push([x.p, x.p, x.p, x.p]); if (x.k.length > CANDLES) x.k.shift(); }
        const c = x.k[x.k.length - 1];
        c[1] = Math.max(c[1], x.p); c[2] = Math.min(c[2], x.p); c[3] = x.p;
      }
    }
  }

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
    settle(u, m) {
      let v = u.cash;
      for (const c in u.pos) v += Math.round(u.pos[c].q * m.q[c].p);
      u.days = m.t / TICKS_PER_DAY; // 玩過的交易日數，暫停與離線不計
      return u.worth = v;
    }
    order(u, m, { code, side, qty }, now) {
      if (!u.nick) throw new GameError('請先設定暱稱');
      if (typeof code !== 'string' || !Object.hasOwn(BY, code)) throw new GameError('找不到這檔股票');
      if (side !== 'buy' && side !== 'sell') throw new GameError('委託方向錯誤');
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1e8) throw new GameError('股數需為正整數');
      const price = m.q[code].p, amount = Math.round(price * qty), f = fee(amount, qty);
      const pos = u.pos[code] || { q: 0, cost: 0 };
      let tax = 0, net, pnl = null;
      if (side === 'buy') {
        net = amount + f;
        if (net > u.cash) throw new GameError('現金不足');
        u.cash -= net; pos.q += qty; pos.cost += net; u.pos[code] = pos;
      } else {
        if (qty > pos.q) throw new GameError('持股不足');
        tax = Math.floor(amount * TAX); net = amount - f - tax;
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
        quotes: Object.fromEntries(Object.entries(m.q).map(([c, x]) => [c, [x.p, x.prev, x.o, x.h, x.l]])),
        candles: Object.hasOwn(BY, code) ? m.q[code].k : []
      };
    }
  }
  const api = { START_CASH, TICK_MS, SPEEDS, MIN_DAYS, FEE, TAX, STOCKS, BY, SECTORS, Market, Game, GameError, fee, snap, tickSize };
  if (typeof module !== 'undefined') module.exports = api; else root.TG = api;
})(globalThis);
