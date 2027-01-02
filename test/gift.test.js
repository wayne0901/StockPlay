const { test } = require('node:test'), assert = require('node:assert'), { DatabaseSync } = require('node:sqlite');
const { createBackend } = require('../backend.js');
test('贈送現金只發給指定玩家，而且只發一次', async () => {
  const db = new DatabaseSync(':memory:'), q = (s, ...a) => db.prepare(s).all(...a);
  await createBackend(q);
  const add = (id, nick) => q('INSERT INTO users VALUES(?,?,?,?)', id, 'acc' + id, 'x', JSON.stringify({ id, nick, cash: 500000, pos: {}, trades: [], worth: 500000 }));
  const cash = id => JSON.parse(q('SELECT data FROM users WHERE id=?', id)[0].data).cash;
  add(1, 'cy'); await createBackend(q); assert.equal(cash(1), 500000);
  add(2, 'cy_'); add(3, '蟑螂大仙'); for (let i = 0; i < 3; i++) await createBackend(q);
  assert.equal(cash(1), 500000); assert.equal(cash(2), 680000); assert.equal(cash(3), 500000); // 收回且從未發出
  q('INSERT INTO kv VALUES(?,?)', 'gift:2027-01-02-3', '1'); // 已發出過：只扣回一次
  for (let i = 0; i < 3; i++) await createBackend(q);
  assert.equal(cash(3), 420000); assert.equal(cash(2), 680000);
});
