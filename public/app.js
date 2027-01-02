{
const { STOCKS, BY, SECTORS, SPEEDS, MIN_DAYS, START_CASH, IDX, VERSION, NEWS } = TG;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt() + ';');
const n0 = x => Math.round(x).toLocaleString('zh-TW');
const px = p => p.toLocaleString('zh-TW', { minimumFractionDigits: p < 1000 ? 2 : 0, maximumFractionDigits: 2 });
const sign = x => x > 0 ? '+' : '', cls = x => x > 0 ? 'up' : x < 0 ? 'down' : '';
const pct = x => sign(x) + (x * 100).toFixed(2) + '%';
const when = t => new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

// 正式版呼叫伺服器；試玩版由 preview.js 提供 window.TG_LOCAL
// 這一頁的代號，伺服器靠它分辨「放在背景」與「已關閉」。只放在記憶體：關閉網頁或瀏覽器後一定消失，
// 不可存進 sessionStorage，手機瀏覽器關閉後重開會把它還原
let page;
const newPage = () => { page = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8).padEnd(6, '0')).join(''); };
newPage();
try { sessionStorage.removeItem('page'); sessionStorage.removeItem('left'); } catch {}
// 離開網站後按上一頁或還原分頁，也算重新開啟
addEventListener('pageshow', e => { if (e.persisted) { newPage(); if (S) load(); } });
async function http(path, body) {
  const r = await fetch('/api/' + path + (path.includes('?') ? '&' : '?') + 'page=' + page, body ? { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error || '發生錯誤'), { status: r.status });
  return d;
}
const call = window.TG_LOCAL ? (path, body) => window.TG_LOCAL(path, body, page) : http;

let S = null, code = '2330', side = 'buy', unit = 1, sector = '', sort = '', shown = 60, order = null, mode = 'login', tab = 'market', boardKind = 'total', seq = 0, toastT;
const press = (box, key, val) => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset[key] === String(val)));
function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 4000); }

function gate(nick) {
  S = null; lastNews = lastAuto = null; hidePop(); $('story').close(); $('app').hidden = true; $('gate').hidden = false;
  $('auth').hidden = nick; $('nickform').hidden = !nick; $('gateerr').textContent = '';
}
// 網站更新後，開著的舊頁面自動重新載入。同一版只試一次，避免更新途中一直重載
function renew(v) {
  let tried; try { tried = sessionStorage.getItem('renewed'); sessionStorage.setItem('renewed', v); } catch { tried = v; }
  if (tried === v) toast('遊戲已更新，請重新整理頁面'); else location.reload();
}
async function load() {
  const my = ++seq;
  try {
    const d = await call('state?code=' + code);
    if (my !== seq) return;
    $('offline').hidden = true;
    if (!d.me.nick) { if ($('nickform').hidden || $('gate').hidden) gate(true); return; }
    if (d.version !== VERSION) { renew(d.version); return; }
    S = d; $('gate').hidden = true; $('app').hidden = false; draw(); announce(); announceAuto();
  } catch (e) {
    if (my !== seq) return;
    if (e.status === 401) { if ($('gate').hidden || $('auth').hidden) gate(false); }
    else if (S) $('offline').hidden = false;
    else { if ($('gate').hidden) gate(false); $('gateerr').textContent = '無法連線到伺服器，請稍後再試'; }
  }
}

const quote = c => { const i = IDX.get(c); return [S.p[i], S.prev[i]]; };
const shares = () => { const v = Number($('qty').value.replace(/,/g, '')); return Number.isInteger(v) && v > 0 ? v * unit : 0; };
function maxBuy(p) {
  let q = Math.max(0, Math.floor(S.me.cash / p));
  while (q > 0 && Math.round(p * q) > S.me.cash) q--;
  return q;
}
const boardRow = (r, full) => `<li class="${r.me ? 'me' : ''}"><i>${r.rank}</i><span>${esc(r.nick)}${r.me ? '（你）' : ''}</span><em>$${n0(r.value)}</em>${full ? `<em class="${cls(r.value - START_CASH)}">${pct(r.value / START_CASH - 1)}</em>` : ''}</li>`;

const dailyRow = r => `<li class="${r.me ? 'me' : ''}"><i>${r.rank}</i><span>${esc(r.nick)}${r.me ? '（你）' : ''}</span><em class="${cls(r.value)}">${sign(r.value)}${n0(r.value)}</em><em class="days">${n0(r.days)} 日</em></li>`;
function drawRank() {
  const d = boardKind === 'daily', m = S.me;
  press($('boards'), 'b', boardKind);
  $('count').textContent = d
    ? `每日平均獲利（元）＝總損益 ÷ 玩過的交易日數。滿 ${MIN_DAYS} 個交易日才列入，` + (m.dailyRank ? `你目前第 ${m.dailyRank} 名，共 ${S.dailyPlayers} 人上榜。` : `你還差 ${(Math.ceil((MIN_DAYS - m.days) * 10) / 10).toFixed(1)} 個交易日。`)
    : `依總資產（現金加持股市值）排序，共 ${S.players} 位玩家，顯示前 100 名。每位玩家的市場走勢各自獨立。`;
  $('board').innerHTML = (d ? S.dailyBoard.map(dailyRow) : S.board.map(r => boardRow(r, true))).join('') || `<li class="none"><span></span><span>還沒有玩家滿 ${MIN_DAYS} 個交易日</span></li>`;
}
function listCodes() {
  const f = $('find').value.trim().toLowerCase();
  const list = STOCKS.filter(s => (!sector || (sector === '*' ? S.me.pos[s.code] : s.sector === sector)) && (s.code + s.name).toLowerCase().includes(f));
  if (sort) {
    const r = s => { const [p, prev] = quote(s.code); return (p / prev - 1) * (sort === 'up' ? -1 : 1); };
    list.sort((a, b) => r(a) - r(b));
  }
  return list;
}
// reset：使用者改了條件，重新排序並回到頂端。平常每 10 秒才重排一次，避免按下時列表跳動
function drawList(reset) {
  if (reset) { shown = 60; $('rows').scrollTop = 0; }
  if (reset || !order || sector === '*' || (sort && Date.now() - order.at > 10000)) order = { at: Date.now(), list: listCodes() };
  const list = order.list.slice(0, shown), box = $('rows'), ids = list.map(s => s.code).join() + '/' + order.list.length;
  $('found').textContent = `${n0(order.list.length)} 檔`;
  // 名單沒變時只更新數字，避免捲動位置與焦點跳動
  if (box.dataset.ids !== ids) {
    box.dataset.ids = ids;
    box.innerHTML = (list.map(s => `<button data-c="${s.code}"><span><b>${esc(s.name)}</b><small>${s.code}・${s.sector}</small></span><span></span><span></span></button>`).join('') || `<p class="none">${sector === '*' ? '還沒有持股' : '找不到符合的股票'}</p>`)
      + (order.list.length > shown ? '<button id="more">顯示更多</button>' : '');
  }
  for (const b of box.querySelectorAll('[data-c]')) {
    const [p, prev] = quote(b.dataset.c), c = cls(p - prev);
    b.setAttribute('aria-pressed', b.dataset.c === code);
    b.children[1].textContent = px(p); b.children[2].textContent = pct(p / prev - 1);
    b.children[1].className = b.children[2].className = c;
    b.classList.toggle('auto', !!S.me.auto[b.dataset.c]?.on);
  }
}
function drawChart() {
  const box = $('chart'), W = box.clientWidth, H = box.clientHeight, k = S.candles;
  if (!W || !k.length) return;
  const show = k.slice(-Math.max(20, Math.floor((W - 60) / 9))), R = 58, step = (W - R) / show.length;
  let hi = Math.max(...show.map(c => c[1])), lo = Math.min(...show.map(c => c[2]));
  const pad = (hi - lo) * .06 || hi * .01; hi += pad; lo -= pad;
  const y = v => 8 + (hi - v) / (hi - lo) * (H - 34);
  let s = '';
  for (let i = 0; i < 5; i++) { const v = lo + (hi - lo) * (i + .5) / 5; s += `<line x1="0" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${W - R + 8}" y="${y(v) + 4}">${v >= 1000 ? n0(v) : v.toFixed(v < 100 ? 2 : 1)}</text>`; }
  show.forEach(([o, h, l, c], i) => {
    const x = (i + .5) * step, col = c > o ? 'var(--up)' : c < o ? 'var(--down)' : 'var(--dim)', w = Math.max(3, step * .66);
    s += `<line x1="${x}" x2="${x}" y1="${y(h)}" y2="${y(l)}" stroke="${col}"/><rect x="${x - w / 2}" width="${w}" y="${y(Math.max(o, c))}" height="${Math.max(1.5, Math.abs(y(o) - y(c)))}" fill="${col}"/>`;
  });
  const p = quote(code)[0];
  s += `<line x1="0" x2="${W - R}" y1="${y(p)}" y2="${y(p)}" stroke="var(--ink)" stroke-dasharray="3 4"/><text x="0" y="${H - 4}">${show.length} 根 K 線前</text><text x="${W - R}" y="${H - 4}" text-anchor="end">現在</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${s}</svg>`;
}
function drawOrder() {
  const p = quote(code)[0], q = shares(), net = Math.round(p * q), have = S.me.pos[code]?.q || 0, buy = side === 'buy';
  const bad = S.behind ? '正在補上你離開期間的行情' : !q ? '請輸入數量（正整數）' : buy && net > S.me.cash ? `現金不足，最多可買 ${n0(maxBuy(p))} 股` : !buy && q > have ? `持股不足，目前持有 ${n0(have)} 股` : '';
  $('est').textContent = bad || `${buy ? '預估支出' : '預估收入'} $${n0(net)}`;
  $('send').disabled = !!bad; $('send').className = 'go' + (buy ? '' : ' sell');
  $('send').textContent = `${buy ? '買進' : '賣出'} ${BY[code].name}${q ? ` ${n0(q)} 股` : ''}`;
}
const story = text => NEWS.find(n => n.text === text) || { text, desc: '', hits: [[TG.ALL, 1]] };
const kind = n => n.real ? '真實新聞' : '虛構消息';
// 新消息：左下角通知加提示音。第一次載入時已經在的消息不通知
let lastNews = null, popT, sound = true, audio;
try { sound = localStorage.getItem('sound') !== 'off'; } catch {}
function hidePop() { clearTimeout(popT); $('pop').hidden = true; }
function announce() {
  const n = S.news[0], at = n?.at || 0;
  if (!$('pop').hidden && !S.news.some(x => x.text === $('pop').dataset.n)) hidePop();
  if (S.behind) return;
  if (lastNews === null) { lastNews = at; return; }
  if (!n || at <= lastNews) return;
  lastNews = at;
  const s = story(n.text);
  $('pop').dataset.n = n.text;
  $('pop').innerHTML = `<button class="open" data-n="${esc(n.text)}">${TG_ART(s)}<span><small>市場消息・${kind(s)}</small><b>${esc(n.text)}</b></span></button><button class="x" aria-label="關閉通知">✕</button>`;
  $('pop').hidden = false; clearTimeout(popT); popT = setTimeout(hidePop, 12000);
  if (!document.hidden) ding();
}
// 瀏覽器規定要先點過頁面才能出聲
function wake() { try { audio ||= new AudioContext(); if (audio.state !== 'running') audio.resume().catch(() => {}); } catch {} }
// iPad 與 iPhone 切換 App 後聲音會被系統中斷，下次點畫面時要再喚醒
for (const e of ['touchend', 'pointerup', 'click', 'keydown']) addEventListener(e, wake);
function ding() {
  if (!sound || !audio) return;
  if (audio.state !== 'running') { const at = Date.now(); audio.resume().then(() => { if (Date.now() - at < 2000) ring(); }).catch(() => {}); return; }
  ring();
}
function ring() {
  const t = audio.currentTime;
  for (const [f, v, len] of [[1568, .22, 1.3], [3136, .07, .7], [4704, .03, .35]]) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .005); g.gain.exponentialRampToValueAtTime(.0001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
  }
}
function drawSound() { $('sound').textContent = '提示音：' + (sound ? '開' : '關'); $('sound').setAttribute('aria-pressed', sound); }
$('sound').onclick = () => { sound = !sound; try { localStorage.setItem('sound', sound ? 'on' : 'off'); } catch {} drawSound(); wake(); ding(); };
drawSound();
function openStory(text) {
  const n = story(text); hidePop();
  const side = d => n.hits.filter(h => h[1] === d).map(h => h[0]).join('、');
  $('story').innerHTML = `<div class="pic">${TG_ART(n)}<button class="x" aria-label="關閉">✕</button></div><div class="body"><small class="tag">${kind(n)}${n.real ? '・' + n.real.date : ''}</small><h2 id="storytitle">${esc(n.text)}</h2><p>${esc(n.desc)}</p>
    <dl>${side(1) ? `<div><dt>可能上漲</dt><dd class="up">${side(1)}</dd></div>` : ''}${side(-1) ? `<div><dt>可能下跌</dt><dd class="down">${side(-1)}</dd></div>` : ''}</dl>
    <p class="note">${n.real ? `來源：<a href="${esc(n.real.url)}" target="_blank" rel="noopener noreferrer">${esc(n.real.source)}</a>。新聞內容為真，對遊戲股價的影響是模擬的。圖片為示意插圖。` : '這是虛構消息，實際影響不一定如預期。圖片為示意插圖。'}</p><button class="go" data-close>關閉</button></div>`;
  if (!$('story').open) $('story').showModal();
  $('story').scrollTop = 0;
}
$('pop').onclick = e => { if (e.target.closest('.x')) hidePop(); else if (e.target.closest('.open')) openStory($('pop').dataset.n); };
$('news').onclick = e => { const b = e.target.closest('[data-n]'); if (b) openStory(b.dataset.n); };
$('story').onclick = e => { if (e.target === $('story') || e.target.closest('.x,[data-close]')) $('story').close(); };
function autoText(a) {
  if (!a) return '尚未設定';
  if (!a.on) return '已關閉';
  const b = a.buy && a.next !== 'sell' && `等股價跌到 ${px(a.buy.price)} 買進`, s = a.sell && a.next !== 'buy' && `等股價漲到 ${px(a.sell.price)} 賣出`;
  return '執行中：' + [b, s].filter(Boolean).join('，或');
}
// 換股票或設定有變時才填入欄位，避免蓋掉正在輸入的內容
function drawAuto() {
  const a = S.me.auto[code], key = JSON.stringify([code, a?.buy, a?.sell]);
  if ($('auto').dataset.key !== key) {
    $('auto').dataset.key = key;
    for (const [id, v] of [['lowp', a?.buy?.price], ['lowq', a?.buy?.qty], ['highp', a?.sell?.price], ['highq', a?.sell?.qty]]) $(id).value = v ?? '';
  }
  $('autohead').textContent = `自動交易：${BY[code].name}`;
  $('autostate').textContent = autoText(a) + (a?.on && S.paused ? '（市場暫停中）' : '');
  $('auto').classList.toggle('on', !!a?.on);
  $('autoon').textContent = a?.on ? '更新設定' : '開啟自動'; $('autooff').hidden = !a?.on;
}
// 自動成交時通知；離開期間的多筆合併成一則
let lastAuto = null;
function announceAuto() {
  if (S.behind) return;
  const list = S.me.trades.filter(t => t.auto), at = list[0]?.at || 0;
  if (lastAuto !== null) {
    const fresh = list.filter(t => t.at > lastAuto), t = fresh[0];
    if (fresh.length > 1) toast(`自動交易成交 ${fresh.length} 筆，可到「我的庫存」查看`);
    else if (t) toast(`自動${t.side === 'buy' ? '買進' : '賣出'} ${BY[t.code].name} ${n0(t.qty)} 股，成交價 ${px(t.price)}`);
  }
  lastAuto = Math.max(lastAuto || 0, at);
}
function drawMarket() {
  drawList();
  const [p, prev] = quote(code), [o, h, l] = S.code === code ? S.ohl : [p, p, p], d = p - prev, s = BY[code], have = S.me.pos[code]?.q || 0;
  $('quote').innerHTML = `<h2>${esc(s.name)} <small>${s.code}・${s.sector}</small></h2><strong class="${cls(d)}">${px(p)}</strong><b class="${cls(d)}">${sign(d)}${d.toFixed(2)}（${pct(d / prev)}）</b>
    <span class="ohl">昨收 ${px(prev)}　開 ${px(o)}　高 ${px(h)}　低 ${px(l)}　持有 ${n0(have)} 股</span>`;
  drawChart(); drawOrder(); drawAuto();
  $('mini').innerHTML = S.board.slice(0, 5).map(r => boardRow(r)).join('');
  const key = S.news.map(n => n.at + n.text).join();
  // 名單沒變就不重畫，避免按到一半按鈕被換掉
  if ($('news').dataset.key !== key || !$('news').children.length) {
    $('news').dataset.key = key;
    $('news').innerHTML = S.news.map(n => `<li><button data-n="${esc(n.text)}"><b>${esc(n.text)}</b><small>${when(n.at)}・${esc(n.sector)}・${kind(story(n.text))}</small></button></li>`).join('') || '<li class="none">目前沒有影響股市的消息。每 1 分 15 秒會有一則。</li>';
  }
}
function table(heads, rows) {
  return `<table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td data-l="${i ? heads[i] : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
const gain = (x, more = '') => `<span class="${cls(x)}">${sign(x)}${n0(x)}${more}</span>`;
function drawMine() {
  const ids = Object.keys(S.me.pos);
  // 正在使用表格內按鈕時不重畫，避免鍵盤焦點消失
  if (!$('pos').contains(document.activeElement)) $('pos').innerHTML = ids.length ? table(['股票', '股數', '成本均價', '現價', '市值', '未實現損益', ''], ids.map(c => {
    const { q, cost } = S.me.pos[c], p = quote(c)[0], v = Math.round(p * q);
    return [`<b>${esc(BY[c].name)}</b> <small>${c}</small>`, n0(q), (cost / q).toFixed(2), px(p), n0(v), gain(v - cost, `（${pct(v / cost - 1)}）`), `<button data-c="${c}">交易</button>`];
  })) : '<p class="none">還沒有持股。到「市場」選一檔股票買進。</p>';
  const autos = Object.keys(S.me.auto), cond = r => r ? `${px(r.price)}，${n0(r.qty)} 股` : '—';
  if (!$('autos').contains(document.activeElement)) $('autos').innerHTML = autos.length ? table(['股票', '現價', '低價買進', '高價賣出', '狀態', ''], autos.map(c => {
    const a = S.me.auto[c];
    return [`<b>${esc(BY[c].name)}</b> <small>${c}</small>`, px(quote(c)[0]), cond(a.buy), cond(a.sell), autoText(a), `<button data-c="${c}">設定</button>`];
  })) : '<p class="none">還沒有自動交易。到「市場」選一檔股票，在下單區下方設定。</p>';
  $('trades').innerHTML = S.me.trades.length ? table(['時間', '股票', '買賣', '股數', '成交價', '金額', '已實現損益'], S.me.trades.map(t =>
    [when(t.at), esc(BY[t.code]?.name || t.code), (t.auto ? '自動' : '') + { buy: '買進', sell: '賣出', out: '下架折現' }[t.side], n0(t.qty), px(t.price), n0(t.net), t.pnl === null ? '—' : gain(t.pnl)])) : '<p class="none">成交後會列在這裡，保留最近 100 筆。</p>';
}
function draw() {
  const m = S.me, d = m.worth - START_CASH, held = m.worth - m.cash;
  const cost = Object.values(m.pos).reduce((a, x) => a + x.cost, 0); // 持股市值與買進成本相比，決定紅綠
  $('who').textContent = m.nick;
  $('sum').innerHTML = [['總資產', '$' + n0(m.worth), cls(d)], ['持股市值', '$' + n0(held), cls(held - cost)], ['可用現金', '$' + n0(m.cash)], ['總損益', `${sign(d)}${n0(d)}（${pct(d / START_CASH)}）`, cls(d)], ['排名', `第 ${m.rank} 名，共 ${S.players} 人`]]
    .map(([a, b, c = '']) => `<div><dt>${a}</dt><dd class="${c}">${b}</dd></div>`).join('');
  $('pause').textContent = S.paused ? '繼續' : '暫停'; $('pause').setAttribute('aria-pressed', S.paused);
  press($('rates'), 'r', S.speed);
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== tab);
  $('tabs').querySelectorAll('button').forEach(b => b.dataset.v === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (tab === 'market') drawMarket(); else if (tab === 'mine') drawMine();
  else drawRank();
}
function pick(c) { code = c; tab = 'market'; S.candles = []; $('chart').innerHTML = ''; draw(); load(); if (matchMedia('(max-width:760px)').matches) $('detail').scrollIntoView(); }

$('mode').onclick = e => { const m = e.target.dataset.m; if (!m) return; mode = m; press($('mode'), 'm', m); $('authgo').textContent = m === 'login' ? '登入' : '建立帳號'; $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password'; $('gateerr').textContent = ''; };
async function submit(e, path, body) {
  e.preventDefault(); const b = e.target.querySelector('.go'); b.disabled = true; $('gateerr').textContent = '';
  try { await call(path, body); $('password').value = ''; await load(); } catch (x) { $('gateerr').textContent = x.status ? x.message : '無法連線到伺服器，請稍後再試'; }
  b.disabled = false;
}
$('auth').onsubmit = e => submit(e, mode, { account: $('account').value, password: $('password').value });
$('nickform').onsubmit = e => submit(e, 'nick', { nick: $('nick').value });
$('logout').onclick = async () => { try { await call('logout', {}); newPage(); seq++; $('nick').value = ''; tab = 'market'; gate(!!window.TG_LOCAL); } catch { toast('登出失敗，請再試一次'); } };
$('speed').innerHTML = '<button id="pause"></button><div id="rates">' + SPEEDS.map(r => `<button data-r="${r}" aria-label="${r} 倍速">${r}x</button>`).join('') + '</div>';
async function control(body) {
  try { await call('speed', body); } catch (x) { toast(x.status ? x.message : '連線失敗，請再試一次'); }
  await load(); schedule();
}
$('pause').onclick = () => control({ paused: !S.paused });
$('rates').onclick = e => { if (e.target.dataset.r) control({ speed: +e.target.dataset.r, paused: false }); };
$('boards').onclick = e => { if (e.target.dataset.b) { boardKind = e.target.dataset.b; drawRank(); } };
$('tabs').onclick = e => { if (e.target.dataset.v) { tab = e.target.dataset.v; draw(); } };
$('sec').innerHTML = '<option value="">全部類別</option><option value="*">我的持股</option>' + SECTORS.map(x => `<option>${x}</option>`).join('');
$('sec').onchange = e => { sector = e.target.value; drawList(true); };
$('sort').onchange = e => { sort = e.target.value; drawList(true); };
$('find').oninput = () => drawList(true);
$('rows').onclick = $('pos').onclick = $('autos').onclick = e => { if (e.target.id === 'more') { shown += 60; drawList(); return; } const b = e.target.closest('[data-c]'); if (b) pick(b.dataset.c); };
$('side').onclick = e => { if (e.target.dataset.s) { side = e.target.dataset.s; press($('side'), 's', side); drawOrder(); } };
$('unit').onclick = e => { if (e.target.dataset.u) { unit = +e.target.dataset.u; press($('unit'), 'u', unit); drawOrder(); } };
$('qty').oninput = drawOrder;
$('quick').onclick = e => {
  if (!e.target.dataset.p) return;
  const q = Math.floor((side === 'buy' ? maxBuy(quote(code)[0]) : S.me.pos[code]?.q || 0) * e.target.dataset.p);
  unit = 1; press($('unit'), 'u', 1); $('qty').value = q; drawOrder();
};
let sending = false;
$('order').onsubmit = async e => {
  e.preventDefault(); if (sending || $('send').disabled) return; sending = true;
  try {
    const t = await call('order', { code, side, qty: shares() });
    toast(`已${t.side === 'buy' ? '買進' : '賣出'} ${BY[t.code].name} ${n0(t.qty)} 股，成交價 ${px(t.price)}`);
  } catch (x) { toast(x.status ? x.message : '連線失敗，請到交易紀錄確認是否成交'); }
  sending = false; load();
};
async function setAuto(body, done) {
  $('autoon').disabled = true;
  try { await call('auto', body); toast(done); document.activeElement?.blur?.(); } catch (x) { toast(x.status ? x.message : '連線失敗，請再試一次'); }
  $('autoon').disabled = false; load();
}
$('auto').onsubmit = e => {
  e.preventDefault();
  const num = id => { const v = $(id).value.replace(/,/g, '').trim(); return v === '' ? null : Number(v); };
  const rule = (p, q, name) => { const price = num(p), qty = num(q); if (price === null && qty === null) return null; if (!(price > 0) || !(qty > 0) || !Number.isInteger(qty)) throw new Error(`請填好${name}的價格與股數（股數為正整數）`); return { price, qty }; };
  try { setAuto({ code, on: true, buy: rule('lowp', 'lowq', '買進'), sell: rule('highp', 'highq', '賣出') }, `已開啟 ${BY[code].name} 的自動交易`); } catch (x) { toast(x.message); }
};
$('autooff').onclick = () => setAuto({ code, on: false }, `已關閉 ${BY[code].name} 的自動交易`);
new ResizeObserver(() => { if (S && tab === 'market') drawChart(); }).observe($('chart'));

// 登入畫面：K 線組成的台北天際線
{
  let s = '<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#a80f2a"/><stop offset="1" stop-color="#f58a5b"/></linearGradient><linearGradient id="t" x2="1"><stop offset=".5" stop-color="#fff3e6"/><stop offset=".5" stop-color="#f3c9b4"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/><circle cx="880" cy="330" r="190" fill="#ffc58a"/><path d="M0 620Q150 470 330 570T640 540T930 560T1200 490V800H0Z" fill="#d4493f"/><path d="M0 690Q220 570 470 660T900 630T1200 620V800H0Z" fill="#a82136"/>';
  const hs = [150, 210, 120, 260, 190, 310, 170, 240, 130, 280, 200, 330, 180, 0, 0, 0, 290, 200, 340, 230, 380, 260];
  hs.forEach((h, i) => { if (!h) return; const x = 10 + i * 54, up = i % 3 !== 1, y = 800 - h; s += `<path d="M${x + 19} ${y - 46}V${y}" stroke="${up ? '#7d0b20' : '#0c5a43'}" stroke-width="5"/><rect x="${x}" y="${y}" width="38" height="${h}" fill="${up ? '#7d0b20' : '#0c5a43'}"/><rect x="${x}" y="${y}" width="9" height="${h}" fill="${up ? '#c42a3d' : '#1f8a68'}"/>`; });
  const X = 790;
  s += `<path d="M${X - 62} 800L${X - 44} 590H${X + 44}L${X + 62} 800Z" fill="url(#t)"/>`;
  for (let i = 0; i < 8; i++) { const y = 590 - i * 45; s += `<path d="M${X - 36} ${y}L${X - 52} ${y - 41}H${X + 52}L${X + 36} ${y}Z" fill="url(#t)"/><rect x="${X - 54}" y="${y - 45}" width="108" height="5" fill="#a82136"/>`; }
  s += `<path d="M${X - 24} 230V196H${X - 12}V166H${X + 12}V196H${X + 24}V230Z" fill="url(#t)"/><path d="M${X} 166V80" stroke="#fff3e6" stroke-width="6"/>`;
  $('sky').innerHTML = s;
}
// 放在背景時每分鐘更新一次（手機可能完全凍結，回來時由伺服器補上）。速度越快更新越密；暫停時只偶爾更新排行榜，節省免費方案的請求額度
let timer;
function schedule() {
  clearTimeout(timer);
  const wait = S?.behind ? 50 : document.hidden ? 60000 : !S ? 5000 : S.paused ? 20000 : S.speed >= 10 ? 2000 : S.speed >= 5 ? 3000 : 5000;
  timer = setTimeout(async () => { if (S || !$('nickform').hidden) await load(); schedule(); }, wait);
}
load().then(schedule);
// 切到背景或關閉的當下先存檔（不改變速度），重開時才不會倒退
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S) call('speed', {}).catch(() => {}); schedule(); } else if (S) load().then(schedule); });
}
