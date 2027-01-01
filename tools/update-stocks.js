'use strict';
// 從證交所 OpenAPI 更新 public/stocks.js：node tools/update-stocks.js
// 已在清單中的股票不會移除，避免玩家手上的持股找不到價格。
const fs = require('node:fs'), path = require('node:path');
const OUT = path.join(__dirname, '../public/stocks.js'), API = 'https://openapi.twse.com.tw/v1/';
const INDUSTRY = { '01': '水泥', '02': '食品', '03': '塑膠', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜', '08': '玻璃陶瓷', '09': '造紙', 10: '鋼鐵', 11: '橡膠', 12: '汽車', 14: '建材營造', 15: '航運', 16: '觀光餐旅', 17: '金融保險', 18: '貿易百貨', 20: '其他', 21: '化學', 22: '生技醫療', 23: '油電燃氣', 24: '半導體', 25: '電腦及週邊', 26: '光電', 27: '通信網路', 28: '電子零組件', 29: '電子通路', 30: '資訊服務', 31: '其他電子', 35: '綠能環保', 36: '數位雲端', 37: '運動休閒', 38: '居家生活', 91: '存託憑證' };
// 排在最前面的熱門股
const TOP = '2330 2454 2317 2308 2303 3711 2382 3231 2357 2353 3008 2412 3045 4904 2881 2882 2891 2886 2884 2603 2609 2615 2610 2618 2633 2002 1301 1303 1101 2207 1216 2912'.split(' ');
const get = async p => { const r = await fetch(API + p); if (!r.ok) throw new Error(p + ' HTTP ' + r.status); return r.json(); };
(async () => {
  const [day, avg, co] = await Promise.all(['exchangeReport/STOCK_DAY_ALL', 'exchangeReport/STOCK_DAY_AVG_ALL', 'opendata/t187ap03_L'].map(get));
  const num = s => Number(String(s ?? '').replace(/,/g, '')), industry = new Map(co.map(c => [c['公司代號'], c['產業別']]));
  const mean = new Map(avg.map(a => [a.Code, num(a.ClosingPrice) || num(a.MonthlyAveragePrice)]));
  const all = new Map();
  if (fs.existsSync(OUT)) for (const s of require(OUT).list) all.set(s.code, s);
  const skipped = [];
  for (const { Code: code, Name, ClosingPrice } of day) {
    // 當天沒成交的用當月均價；兩者都沒有（多為長期停牌）就略過
    const base = num(ClosingPrice) || mean.get(code), ind = industry.get(code);
    if (!(base > 0)) { if (!all.has(code)) skipped.push(code + Name); continue; }
    const sector = ind ? INDUSTRY[ind] || '其他' : /^00/.test(code) ? 'ETF' : /^01/.test(code) ? 'REITs' : /^02/.test(code) ? 'ETN' : '特別股';
    all.set(code, { code, name: Name.trim(), sector, base });
  }
  const group = s => TOP.includes(s.code) ? TOP.indexOf(s.code) - 100 : { 特別股: 1, ETF: 2, ETN: 3, REITs: 4 }[s.sector] || 0;
  const list = [...all.values()].sort((a, b) => group(a) - group(b) || (a.code < b.code ? -1 : 1));
  const d = day[0].Date, date = `${+d.slice(0, 3) + 1911}-${d.slice(3, 5)}-${d.slice(5)}`;
  fs.writeFileSync(OUT, `// 由 tools/update-stocks.js 產生，請勿手動編輯。欄位：代號|名稱|類別|收盤價
(function (root) {
  const date = '${date}';
  const list = \`
${list.map(s => [s.code, s.name.replace(/[|\`$\\]/g, ''), s.sector, s.base].join('|')).join('\n')}
\`.trim().split('\\n').map(l => { const [code, name, sector, base] = l.split('|'); return { code, name, sector, base: +base }; });
  const api = { date, list };
  if (typeof module !== 'undefined') module.exports = api; else root.TG_STOCKS = api;
})(globalThis);
`);
  const n = {}; for (const s of list) n[s.sector] = (n[s.sector] || 0) + 1;
  console.log(date, '共', list.length, '檔', n); console.log('略過', skipped.length, '檔：', skipped.join(' '));
})();
