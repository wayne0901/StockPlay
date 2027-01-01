'use strict';
// 從證交所 OpenAPI 更新 public/stocks.js：node tools/update-stocks.js
// 只收錄下方 KNOWN 名單：大眾熟悉的公司與 ETF。要增減股票就改名單（用證交所簡稱），再執行一次。
// 被移出清單的持股會在玩家下次上線時，以最後價格免費用折現。
const fs = require('node:fs'), path = require('node:path');
const OUT = path.join(__dirname, '../public/stocks.js'), API = 'https://openapi.twse.com.tw/v1/';
const INDUSTRY = { '01': '水泥', '02': '食品', '03': '塑膠', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜', '08': '玻璃陶瓷', '09': '造紙', 10: '鋼鐵', 11: '橡膠', 12: '汽車', 14: '建材營造', 15: '航運', 16: '觀光餐旅', 17: '金融保險', 18: '貿易百貨', 20: '其他', 21: '化學', 22: '生技醫療', 23: '油電燃氣', 24: '半導體', 25: '電腦及週邊', 26: '光電', 27: '通信網路', 28: '電子零組件', 29: '電子通路', 30: '資訊服務', 31: '其他電子', 35: '綠能環保', 36: '數位雲端', 37: '運動休閒', 38: '居家生活', 91: '存託憑證' };
// 依顯示順序排列
const KNOWN = `
台積電 聯發科 鴻海 台達電 聯電 日月光投控 廣達 緯創 華碩 宏碁 大立光 中華電 台灣大 遠傳
富邦金 國泰金 中信金 兆豐金 玉山金 元大金 第一金 華南金 合庫金 台新新光金 永豐金 凱基金 彰銀 臺企銀 上海商銀 台中銀 遠東銀 王道銀行 中租-KY 裕融
長榮 陽明 萬海 華航 長榮航 星宇航空 台灣虎航 台灣高鐵 裕民 慧洋-KY 嘉里大榮
統一 統一超 全家 寶雅 味全 佳格 大成 卜蜂 聯華食 愛之味 泰山 黑松 天仁 宏亞 南僑 福壽 臺鹽 葡萄王
王品 八方雲集 美食-KY 晶華 國賓 六福 雄獅 遠百 三商 特力 全國電 燦坤 富邦媒 東森 寶島科
和泰車 裕隆 中華 裕日車 三陽工業 巨大 美利達 正新 建大 南港
寶成 豐泰 儒鴻 聚陽 遠東新 麗嬰房 喬山 大魯閣
台塑 南亞 台化 台塑化 中鋼 台泥 亞泥 台玻 中石化 永豐餘 正隆 長興 華新 大亞
花仙子 毛寶 康那香 櫻花 和成 聲寶 大同 東元 士電 華城 中興電
中保科 新保 大台北 台汽電 信義 一零四 漢翔 雷虎 台船 中鼎
興富發 華固 遠雄 國建 冠德 長虹 潤泰新 潤泰全
藥華藥 保瑞 國光生
仁寶 英業達 和碩 微星 技嘉 光寶科 佳世達 宏達電 神達 可成 正崴 鴻準 藍天 映泰 圓剛 友訊 創見 威剛 研華 緯穎 智邦 啟碁
瑞昱 聯詠 南亞科 華邦電 旺宏 力積電 威盛 義隆 凌陽 矽統 京元電子 世芯-KY 創意 群創 友達 國巨* 欣興 南電 景碩 臻鼎-KY 華通 台光電 金像電 奇鋐 川湖 上銀 大聯大 文曄 聯強 精誠
元大台灣50 元大高股息 富邦台50 國泰永續高股息 群益台灣精選高息 復華台灣科技優息 元大台灣價值高息 元大台灣高息低波 富邦科技 國泰台灣科技龍頭 國泰費城半導體 富邦NASDAQ 元大台灣50正2 元大台灣50反1
`.trim().split(/\s+/);
// 上櫃公司不在證交所資料中，收盤價改由 Yahoo 財經取得；名稱也要列在 KNOWN
const OTC = [['5903', '全家', '貿易百貨'], ['5904', '寶雅', '貿易百貨'], ['3260', '威剛', '半導體'], ['5312', '寶島科', '生技醫療']];
async function otcClose(code) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${code}.TWO?range=5d&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(code + ' HTTP ' + r.status);
  const close = (await r.json()).chart.result[0].indicators.quote[0].close.filter(p => p > 0).at(-1);
  if (!close) throw new Error(code + ' 沒有收盤價');
  return +close.toFixed(2);
}
const get = async p => { const r = await fetch(API + p); if (!r.ok) throw new Error(p + ' HTTP ' + r.status); return r.json(); };
(async () => {
  const [day, avg, co] = await Promise.all(['exchangeReport/STOCK_DAY_ALL', 'exchangeReport/STOCK_DAY_AVG_ALL', 'opendata/t187ap03_L'].map(get));
  const num = s => Number(String(s ?? '').replace(/,/g, '')), industry = new Map(co.map(c => [c['公司代號'], c['產業別']]));
  const mean = new Map(avg.map(a => [a.Code, num(a.ClosingPrice) || num(a.MonthlyAveragePrice)]));
  const all = [];
  for (const { Code: code, Name, ClosingPrice } of day) {
    // 當天沒成交的用當月均價
    const base = num(ClosingPrice) || mean.get(code), ind = industry.get(code);
    if (!(base > 0) || (!ind && !/^00/.test(code))) continue;
    all.push({ code, name: Name.trim(), sector: ind ? INDUSTRY[ind] || '其他' : 'ETF', base });
  }
  for (const [code, name, sector] of OTC) all.push({ code, name, sector, base: await otcClose(code) });
  const byName = new Map(all.map(s => [s.name, s]));
  const list = [...new Set(KNOWN)].map(n => byName.get(n)).filter(Boolean), missing = KNOWN.filter(n => !byName.has(n));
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
  if (missing.length) console.log('找不到：', missing.join(' '));
  console.log(date, '共', list.length, '檔', n);
})();
