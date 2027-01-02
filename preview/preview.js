// 單機試玩版：同一套遊戲引擎直接在瀏覽器執行，不需帳號，進度只存在這台裝置。
{
  const KEY = 'taigu-preview-v1';
  let d = null; try { d = JSON.parse(localStorage.getItem(KEY)); } catch {}
  let market = new TG.Market(d?.market); const game = new TG.Game(d ? [d.user] : []);
  if (d) game.cashOut(d.user, market, Date.now());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ market, user: me })); } catch {} };
  let me = d ? game.users.get(1) : game.addPlayer(1);
  setInterval(save, 15000);
  window.TG_LOCAL = async (path, body, page) => {
    try {
      market.advance(Date.now(), page, at => game.runAuto(me, market, at));
      if (path.startsWith('state')) return structuredClone(game.view(me, market, path.split('=')[1]));
      if (path === 'nick') game.setNick(me, body.nick);
      else if (path === 'order') { const t = game.order(me, market, body, Date.now()); save(); return t; }
      else if (path === 'auto') game.setAuto(me, body);
      else if (path === 'speed') market.control(body);
      else if (path === 'logout') me = game.addPlayer(1);
      save(); return { ok: true };
    } catch (e) { throw Object.assign(e, { status: 400 }); }
  };
  const reset = document.getElementById('logout'); reset.textContent = '重新開始';
  reset.addEventListener('click', e => {
    if (reset.dataset.sure) { delete reset.dataset.sure; reset.textContent = '重新開始'; return; }
    e.stopImmediatePropagation(); reset.dataset.sure = 1; reset.textContent = '再按一次清除進度';
    setTimeout(() => { delete reset.dataset.sure; reset.textContent = '重新開始'; }, 4000);
  }, true);
  document.querySelector('#nickform h2').textContent = '單機試玩版';
  document.querySelector('#nickform p').textContent = '不需帳號，進度只存在這台裝置。先取個暱稱：';
}
