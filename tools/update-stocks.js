'use strict';
// 從證交所 OpenAPI 更新 public/stocks.js：node tools/update-stocks.js
// 只留熱門股：下方 TOP 名單、當日成交金額前 80 名與市值前 50 名的公司，加上成交金額前 20 名的 ETF。
// 被移出清單的持股會在玩家下次上線時，以最後價格免費用折現。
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
  const shares = new Map(co.map(c => [c['公司代號'], num(c['已發行普通股數或TDR原股發行股數'])]));
  const all = [];
  for (const { Code: code, Name, ClosingPrice, TradeValue } of day) {
    // 當天沒成交的用當月均價
    const base = num(ClosingPrice) || mean.get(code), ind = industry.get(code);
    if (!(base > 0) || (!ind && !/^00/.test(code))) continue;
    all.push({ code, name: Name.trim(), sector: ind ? INDUSTRY[ind] || '其他' : 'ETF', base, traded: num(TradeValue), cap: ind === '91' ? 0 : base * (shares.get(code) || 0) });
  }
  const best = (list, key, n) => [...list].sort((a, b) => b[key] - a[key]).slice(0, n);
  const firms = all.filter(s => s.sector !== 'ETF'), funds = all.filter(s => s.sector === 'ETF');
  const keep = new Set([...firms.filter(s => TOP.includes(s.code)), ...best(firms, 'traded', 80), ...best(firms, 'cap', 50), ...best(funds, 'traded', 20)]);
  // 排序：TOP 名單、其他公司、ETF，後兩者依成交金額
  const group = s => TOP.includes(s.code) ? TOP.indexOf(s.code) - 100 : s.sector === 'ETF' ? 1 : 0;
  const list = [...keep].sort((a, b) => group(a) - group(b) || b.traded - a.traded);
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
  console.log(date, '共', list.length, '檔', n);
})();
