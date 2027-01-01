const { test } = require('node:test'), assert = require('node:assert');
const { Market, Game, STOCKS, tickSize, START_CASH } = require('../public/game.js');
const mk = () => { const g = new Game(new Market()), u = g.addPlayer(1); g.setNick(u, '小明'); return { g, u }; };

test('起始資金 100 萬，買賣費用正確', () => {
  const { g, u } = mk(); assert.equal(u.cash, START_CASH);
  g.market.q['2330'].p = 1000;
  g.order(u, { code: '2330', side: 'buy', qty: 100 }, 0);
  assert.equal(u.cash, 1e6 - 100000 - 142);
  const t = g.order(u, { code: '2330', side: 'sell', qty: 100 }, 0);
  assert.equal(u.cash, 1e6 - 142 - 142 - 300); assert.equal(t.pnl, -584); assert.deepEqual(u.pos, {});
});
test('拒絕不合法委託且不改變資產', () => {
  const { g, u } = mk(), before = JSON.stringify(u);
  for (const o of [{ code: '2330', side: 'buy', qty: 1000000 }, { code: '2330', side: 'sell', qty: 1 }, { code: '2330', side: 'buy', qty: -5 },
    { code: '2330', side: 'buy', qty: 1.5 }, { code: '2330', side: 'buy', qty: '10' }, { code: 'constructor', side: 'buy', qty: 1 }, { code: '2330', side: 'x', qty: 1 }])
    assert.throws(() => g.order(u, o, 0));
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
