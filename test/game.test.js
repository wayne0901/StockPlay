const { test } = require('node:test'), assert = require('node:assert');
const { Market, Game, STOCKS, tickSize, START_CASH } = require('../public/game.js');
const mk = () => { const g = new Game(), m = new Market(), u = g.addPlayer(1); g.setNick(u, '小明'); return { g, m, u }; };

test('起始資金 100 萬，買賣費用正確', () => {
  const { g, m, u } = mk(); assert.equal(u.cash, START_CASH);
  m.q['2330'].p = 1000;
  g.order(u, m, { code: '2330', side: 'buy', qty: 100 }, 0);
  assert.equal(u.cash, 1e6 - 100000 - 142);
  const t = g.order(u, m, { code: '2330', side: 'sell', qty: 100 }, 0);
  assert.equal(u.cash, 1e6 - 142 - 142 - 300); assert.equal(t.pnl, -584); assert.deepEqual(u.pos, {});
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
  for (let i = 0; i < 40000; i++) {
    m.tick(0);
    for (const s of STOCKS) { const x = m.q[s.code]; assert.ok(x.p <= x.prev * 1.1 + 1e-9 && x.p >= x.prev * .9 - 1e-9, s.code);
      const r = x.p / tickSize(x.p); assert.ok(Math.abs(r - Math.round(r)) < 1e-6, s.code + ' ' + x.p); }
  }
  const r = STOCKS.map(s => m.q[s.code].p / m.q[s.code].base).sort((a, b) => a - b);
  console.log('現價/起始價 範圍', r[0].toFixed(2), r.at(-1).toFixed(2)); assert.ok(r[0] > .2 && r.at(-1) < 4);
});
test('速度與暫停：倍速推進、暫停不動、離線不補跑', () => {
  const m = new Market(); let now = m.last;
  const run = () => { const t = m.t; now += 6000; m.advance(now); return m.t - t; };
  for (const speed of [1, 2, 3, 5, 10, 20]) { m.control({ speed }); assert.equal(run(), 2 * speed); }
  m.control({ paused: true }); const p = JSON.stringify(m.q); assert.equal(run(), 0); assert.equal(JSON.stringify(m.q), p);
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
test('市場消息每 45 秒一則，與倍速無關，暫停時不出現', () => {
  for (const speed of [1, 20]) {
    const m = new Market(); let now = m.last; m.control({ speed });
    const run = s => { for (let i = 0; i < s; i += 5) m.advance(now += 5000); };
    run(40); assert.equal(m.news.length, 0); run(5); assert.equal(m.news.length, 1);
    run(405); assert.equal(m.news.length, 10);
    m.news.forEach((n, i) => { assert.ok(n.text.length > 5); if (i) { assert.equal(m.news[i - 1].at - n.at, 45000); assert.notEqual(m.news[i - 1].sector, n.sector); } });
    m.control({ paused: true }); run(100); assert.equal(m.news.length, 10);
  }
});
