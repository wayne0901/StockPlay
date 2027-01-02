'use strict';
// 改過 public/ 後執行 npm run stamp：依內容算出版本碼，寫進 game.js 與 index.html。
// 伺服器的版本碼和玩家開著的頁面不同時，頁面會自動重新載入；網址加上 ?v= 可避免拿到舊快取。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const P = path.join(__dirname, '../public'), read = f => fs.readFileSync(path.join(P, f), 'utf8');
const html = s => s.replace(/(src|href)="([\w-]+\.(?:js|css))(?:\?v=\w*)?"/g, (_, a, f) => `${a}="${f}?v=${id}"`);
const game = s => s.replace(/BUILD = '\w*'/, `BUILD = '${id}'`);
let id = '';
const blank = f => f === 'index.html' ? html(read(f)) : f === 'game.js' ? game(read(f)) : read(f);
const files = fs.readdirSync(P).filter(f => /\.(js|css|html)$/.test(f)).sort();
id = crypto.createHash('sha256').update(files.map(f => f + blank(f)).join('\0')).digest('hex').slice(0, 10);
const want = { 'index.html': html(read('index.html')), 'game.js': game(read('game.js')) };
module.exports = Object.entries(want).every(([f, s]) => s === read(f));
if (require.main === module) { for (const f in want) fs.writeFileSync(path.join(P, f), want[f]); console.log('版本碼', id); }
