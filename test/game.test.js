const { test } = require('node:test'), assert = require('node:assert');
const { Market, Game, STOCKS, IDX, SECTORS, NEWS, ALL, isFund, tickSize, START_CASH } = require('../public/game.js');
const mk = () => { const g = new Game(), m = new Market(), u = g.addPlayer(1); g.setNick(u, '小明'); return { g, m, u }; };

test('起始資金 100 萬，買賣不收費用', () => {
  const { g, m, u } = mk(); assert.equal(u.cash, START_CASH);
  m.p[IDX.get('2330')] = 1000;
  g.order(u, m, { code: '2330', side: 'buy', qty: 100 }, 0);
  assert.equal(u.cash, 1e6 - 100000);
  const t = g.order(u, m, { code: '2330', side: 'sell', qty: 100 }, 0);
  assert.equal(u.cash, 1e6); assert.equal(t.pnl, 0); assert.deepEqual(u.pos, {});
});
test('拒絕不合法委託且不改變資產', () => {
  const { g, m, u } = mk(), before = JSON.stringify(u);
  for (const o of [{ code: '2330', side: 'buy', qty: 1000000 }, { code: '2330', side: 'sell', qty: 1 }, { code: '2330', side: 'buy', qty: -5 },
    { code: '2330', side: 'buy', qty: 1.5 }, { code: '2330', side: 'buy', qty: '10' }, { code: 'constructor', side: 'buy', qty: 1 }, { code: '2330', side: 'x', qty: 1 }])
    assert.throws(() => g.order(u, m, o, 0));
  assert.equal(JSON.stringify(u), before);
});
test('暱稱不可重複、不可更改', () => {
  const { g, u } = mk(), v = g.addPlayer(2);
  assert.throws(() => g.setNick(v, '小明')); assert.throws(() => g.setNick(v, '<b>x')); assert.throws(() => g.setNick(u, '小華'));
});
test('長時間模擬：漲跌幅 10% 內、符合升降單位、價格不失控', () => {
  const m = new Market();
  for (let n = 0; n < 12000; n++) {
    m.tick();
    if (n % 7) continue;
    for (let i = 0; i < STOCKS.length; i++) {
      const p = m.p[i], t = tickSize(p, isFund(STOCKS[i])), lim = Math.max(m.prev[i] * 0.1, 0) + 1e-9;
      if (!(Math.abs(p - m.prev[i]) <= lim) || Math.abs(p / t - Math.round(p / t)) > 1e-6) assert.fail(STOCKS[i].code + ' ' + p + ' ' + m.prev[i]);
    }
  }
  const r = STOCKS.map((s, i) => m.p[i] / m.base[i]).sort((a, b) => a - b);
  console.log('現價/起始價 範圍', r[0].toFixed(2), r.at(-1).toFixed(2)); assert.ok(r[0] > .2 && r.at(-1) < 4);
});
test('清單：知名公司與 ETF，代號不重複，起始價有效', () => {
  assert.equal(STOCKS.length, 208); assert.equal(STOCKS.filter(isFund).length, 14); assert.equal(IDX.size, STOCKS.length);
  for (const s of STOCKS) assert.ok(s.name && s.sector && s.base > 0, s.code);
});
test('重算的 K 線：90 根、與現價一致、走過的不會改變、存檔還原後相同', () => {
  const m = new Market(); let now = m.last, before; m.control({ speed: 20 });
  for (const s of ['2330', '0050', '1101']) { const d = m.detail(s); assert.equal(d.candles.length, 90); assert.equal(d.candles[89][3], m.price(s)); }
  for (let n = 0; n < 300; n++) {
    const ticks = m.t; m.advance(now += 3000); assert.equal(m.t - ticks, 20);
    if (n % 9) { before = null; continue; }
    const s = STOCKS[n * 7 % STOCKS.length].code; before = m.detail(s).candles;
    assert.equal(before.length, 90); assert.equal(before[89][3], m.price(s));
    m.advance(now += 3000); assert.deepEqual(m.detail(s).candles.slice(0, 89), before.slice(1));
  }
  const r = new Market(JSON.parse(JSON.stringify(m))); m.advance(now += 9000); r.advance(now);
  assert.deepEqual(r.p, m.p); assert.deepEqual(r.detail('1101'), m.detail('1101'));
});
test('舊存檔（32 檔）轉換後保留價格與交易日數；清單增減不會錯位', () => {
  const m = new Market({ t: 801, speed: 5, paused: true, last: 1, news: [], push: [], q: { 2330: { p: 2500, base: 2150 } } });
  assert.equal(m.price('2330'), 2500); assert.equal(m.t, 1000); assert.equal(m.speed, 5); assert.equal(m.price('1101'), 24.25);
  assert.equal(m.detail('2330').candles[89][3], 2500);
  const j = JSON.parse(JSON.stringify(m)), codes = j.codes.split(','), k = codes.indexOf('2454');
  codes.splice(k, 1); j.codes = codes.join(); for (const a of [j.p, j.raw, j.prev, j.base, ...j.snaps.map(x => x.p)]) a.splice(k, 1);
  const r = new Market(j); assert.equal(r.price('2454'), 3740); assert.equal(r.price('2330'), 2500); assert.equal(r.price('2912'), m.price('2912'));
});
test('速度與暫停：倍速推進、暫停不動、離線不補跑', () => {
  const m = new Market(); let now = m.last;
  const run = () => { const t = m.t; now += 6000; m.advance(now); return m.t - t; };
  for (const speed of [1, 2, 3, 5, 10, 20]) { m.control({ speed }); assert.equal(run(), 2 * speed); }
  m.control({ paused: true }); const p = JSON.stringify(m.p); assert.equal(run(), 0); assert.equal(JSON.stringify(m.p), p);
  m.control({ paused: false, speed: 1 }); now += 864e5; const t = m.t; m.advance(now); assert.equal(m.t - t, 5);
  for (const bad of [{ speed: 7 }, { speed: '2' }, { paused: 1 }]) assert.throws(() => m.control(bad));
});
test('兩種排行榜：總資產與每日平均獲利', () => {
  const g = new Game(), add = (id, nick, worth, days) => Object.assign(g.addPlayer(id), { nick, worth, days });
  add(1, '慢', 1030000, 3); add(2, '快', 1100000, 50); add(3, '新手', 1200000, 2.9); add(4, '舊資料', undefined, undefined);
  const m = new Market(), me = add(5, '我', 1e6, 0); m.t = 800;
  const v = g.view(me, m, '2330');
  assert.deepEqual(v.board.map(r => r.nick), ['新手', '快', '慢', '舊資料', '我']);
  assert.deepEqual(v.dailyBoard.map(r => [r.nick, r.value, r.rank]), [['慢', 10000, 1], ['快', 2000, 2], ['我', 0, 3]]);
  assert.equal(v.me.dailyRank, 3); assert.equal(v.me.rank, 4);
});
test('市場消息每 75 秒一則，與倍速無關，暫停時不出現', () => {
  for (const speed of [1, 20]) {
    const m = new Market(); let now = m.last; m.control({ speed });
    const run = s => { for (let i = 0; i < s; i += 5) m.advance(now += 5000); };
    run(70); assert.equal(m.news.length, 0); run(5); assert.equal(m.news.length, 1);
    run(675); assert.equal(m.news.length, 10);
    m.news.forEach((n, i) => { assert.ok(n.text.length > 5); if (i) { assert.equal(m.news[i - 1].at - n.at, 75000); assert.notEqual(m.news[i - 1].sector, n.sector); } });
    m.control({ paused: true }); run(100); assert.equal(m.news.length, 10);
  }
});
test('持股移出清單：以最後價格折現、只處理一次', () => {
  const g = new Game(), u = g.addPlayer(1); g.setNick(u, '持有者');
  const j = JSON.parse(JSON.stringify(new Market())); j.codes += ',9999';
  for (const a of [j.p, j.raw, j.prev, j.base, ...j.snaps.map(x => x.p)]) a.push(50);
  u.cash = 500000; u.pos = { 9999: { q: 1000, cost: 45000 }, 2330: { q: 10, cost: 21500 } };
  const m = new Market(j);
  assert.equal(g.cashOut(u, m, 5), true); assert.equal(u.cash, 550000); assert.deepEqual(Object.keys(u.pos), ['2330']);
  assert.deepEqual([u.trades[0].side, u.trades[0].net, u.trades[0].pnl], ['out', 50000, 5000]);
  assert.equal(g.cashOut(u, m, 6), false); assert.equal(g.settle(u, m), 550000 + m.price('2330') * 10);
});
test('消息：內容不重複、對象都存在、每個產業都有利多與利空、一輪內不重複', () => {
  assert.ok(NEWS.length > 200); assert.equal(new Set(NEWS.map(n => n.text)).size, NEWS.length);
  const seen = new Set();
  for (const n of NEWS) for (const [s, d] of n.hits) { assert.ok(s === ALL || SECTORS.includes(s), n.text + ' ' + s); seen.add(s + d); }
  for (const s of [ALL, ...SECTORS.filter(s => s !== 'ETF')]) assert.ok(seen.has(s + 1) && seen.has(s + -1), s);
  const m = new Market(), got = [];
  for (let i = 0; i < NEWS.length; i++) { m.publish(i); got.push(m.news[0].text); }
  assert.equal(new Set(got).size, NEWS.length); m.publish(0); assert.ok(m.news[0].text);
});
test('大盤消息影響全部股票，重算的 K 線仍與現價一致', () => {
  const m = new Market(); let now = m.last; m.control({ speed: 5 });
  for (let i = 0; i < 400; i++) { m.advance(now += 5000); if (i % 50 === 0) for (const c of ['2330', '0050', '5903']) assert.equal(m.detail(c).candles[89][3], m.price(c)); }
  const a = new Market(JSON.parse(JSON.stringify(m))), b = new Market(JSON.parse(JSON.stringify(m)));
  a.push.push({ sector: ALL, d: 0.0005, from: a.t, to: a.t + 40 }); for (let i = 0; i < 40; i++) { a.tick(); b.tick(); }
  assert.ok(STOCKS.every((s, i) => a.raw[i] >= b.raw[i]));
});
test('舊消息只清空一次，新消息存檔後保留，股價不受影響', () => {
  const m = new Market(); m.publish(1); m.publish(2); m.tick();
  const j = JSON.parse(JSON.stringify(m)); assert.equal(new Market(j).news.length, 2);
  delete j.newsRound; const r = new Market(j);
  assert.equal(r.news.length, 0); assert.deepEqual(r.p, m.p); assert.deepEqual(r.push, m.push);
  r.publish(3); assert.equal(new Market(JSON.parse(JSON.stringify(r))).news.length, 1);
});
test('放在背景會補上整段時間與消息；關閉重開不補；暫停不動', () => {
  const m = new Market(), A = 'pageaaaa', B = 'pagebbbb'; let now = m.last;
  const drain = p => { let n = 0; do { m.advance(now, p); n++; } while (m.owed > 0 && n < 1000); return n; };
  m.advance(now, A); let t = m.t; now += 36e5; drain(A);
  assert.equal(m.t - t, 1200); assert.equal(m.news.length, 12); assert.ok(m.news[0].at > now - 75000 && m.news[1].at === m.news[0].at - 75000);
  t = m.t; now += 36e5; drain(B); assert.equal(m.t - t, 0);
  m.control({ speed: 20 }); t = m.t; now += 36e5; m.advance(now, B); assert.ok(m.owed > 0 && m.t - t < 3400);
  const r = new Market(JSON.parse(JSON.stringify(m))); assert.equal(r.owed, m.owed); assert.equal(r.page, B);
  m.control({ speed: 1 }); assert.ok(drain(B) > 1); assert.equal(m.t - t, 24000); assert.equal(m.detail('2330').candles[89][3], m.price('2330'));
  m.control({ paused: true }); t = m.t; now += 36e5; drain(B); m.control({ paused: false }); drain(B); assert.equal(m.t, t);
  now += 30 * 864e5; drain(B); assert.equal(m.t - t, 28800);
});
test('消息只在影響期間顯示；換速度時總幅度不變、走過的 K 線不變', () => {
  const { g, m, u } = mk(); let now = m.last; const shown = () => g.view(u, m, '2330').news.length;
  m.control({ speed: 20 }); m.publish(now); assert.equal(shown(), 1); for (let i = 0; i < 300; i++) m.tick();
  const code = '2330', before = m.detail(code).candles, sum = () => m.push.reduce((a, n) => a + n.d * (n.to - n.from), 0), total = sum();
  m.control({ speed: 1 }); assert.ok(Math.abs(sum() - total) < 1e-12); assert.deepEqual(m.detail(code).candles, before);
  for (let i = 0; i < 24; i++) m.tick(); assert.equal(shown(), 1); m.tick(); assert.equal(shown(), 0);
  assert.equal(m.detail(code).candles[89][3], m.price(code));
});
test('每則消息都有內容；真實新聞有日期、來源與連結，且不會太久才出現', () => {
  for (const n of NEWS) { assert.ok(n.desc.length >= 20, n.text); if (n.real) assert.ok(/^202\d\/\d+\/\d+$/.test(n.real.date) && n.real.source && n.real.url.startsWith('https://')); }
  const m = new Market(); let c = 0; for (let i = 0; i < 60; i++) { m.publish(i); if (NEWS.find(n => n.text === m.news[0].text).real) c++; } assert.ok(c >= 3, String(c));
});
test('每則消息都畫得出插圖', () => {
  global.window = {}; require('../public/art.js'); const art = window.TG_ART, [keys, sector, words] = art.keys;
  for (const k of [...Object.values(sector), ...words.map(w => w[1])]) assert.ok(keys.includes(k), k);
  for (const n of NEWS) assert.ok(!/undefined|NaN/.test(art(n)), n.text);
  assert.ok(new Set(NEWS.map(n => art(n))).size > 250); delete global.window;
});
test('版本碼是最新的（改過 public/ 要執行 npm run stamp）', () => { assert.ok(require('../tools/stamp.js')); });
test('自動交易：每檔分開、低買高賣輪流、只設一邊成交一次、不足時部分成交', () => {
  const { g, m, u } = mk(), set = (c, p) => { m.p[IDX.get(c)] = p; }, q = c => u.pos[c]?.q || 0, run = () => g.runAuto(u, m, 1);
  g.setAuto(u, { code: '2330', on: true, buy: { price: 900, qty: 100 }, sell: { price: 1100, qty: 60 } });
  g.setAuto(u, { code: '2603', on: true, buy: { price: 100, qty: 50 } });
  set('2330', 1000); set('2603', 101); assert.equal(run(), false);
  set('2330', 890); assert.equal(run(), true); assert.equal(q('2330'), 100); assert.equal(u.trades[0].price, 890); assert.ok(u.trades[0].auto);
  assert.equal(run(), false); assert.equal(q('2330'), 100); // 停在低點不會重複買
  set('2330', 1100); run(); assert.equal(q('2330'), 40); assert.equal(run(), false); set('2330', 900); run(); assert.equal(q('2330'), 140);
  g.order(u, m, { code: '2330', side: 'sell', qty: 140 }, 0); run(); assert.equal(q('2330'), 100); // 自己賣光後重新等買進
  set('2330', 1000); set('2603', 100); run(); assert.equal(q('2603'), 50); assert.equal(u.auto['2603'].on, false); assert.equal(run(), false);
  u.cash = 1050; g.setAuto(u, { code: '2603', on: true, buy: { price: 100, qty: 50 } }); run(); assert.equal(q('2603'), 60); assert.equal(u.cash, 50);
  g.setAuto(u, { code: '2603', on: true, sell: { price: 100, qty: 999 } }); run(); assert.equal(q('2603'), 0);
  g.setAuto(u, { code: '2330', on: false }); assert.equal(u.auto['2330'].buy.price, 900); set('2330', 1200); assert.equal(run(), false);
  const keep = JSON.stringify(u.auto);
  for (const b of [{}, { buy: { price: 0, qty: 1 } }, { buy: { price: '9', qty: 1 } }, { buy: { price: 9, qty: 1.5 } }, { buy: { price: 10, qty: 1 }, sell: { price: 10, qty: 1 } }, { code: '__proto__', buy: { price: 9, qty: 1 } }, { code: 'x', buy: { price: 9, qty: 1 } }])
    assert.throws(() => g.setAuto(u, { code: '2330', on: true, ...b }));
  assert.equal(JSON.stringify(u.auto), keep);
});
test('自動交易：離開期間補行情時照樣成交，價格符合條件', () => {
  const { g, m, u } = mk(), P = 'pageaaaa', p0 = m.price('2330'); let now = m.last; m.control({ speed: 20 }); m.advance(now, P);
  g.setAuto(u, { code: '2330', on: true, buy: { price: p0 * 0.99, qty: 10 }, sell: { price: p0 * 1.01, qty: 10 } });
  now += 2 * 36e5; do m.advance(now, P, at => g.runAuto(u, m, at)); while (m.owed > 0);
  assert.ok(u.trades.length > 3); for (const t of u.trades) { assert.ok(t.side === 'buy' ? t.price <= p0 * 0.99 : t.price >= p0 * 1.01); assert.ok(t.at <= now && t.at >= now - 2 * 36e5); }
  u.trades.forEach((t, i) => { if (i) assert.notEqual(t.side, u.trades[i - 1].side); });
});
