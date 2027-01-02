# Stock Sandbox（股市沙盒）

台股模擬交易網站：註冊帳號、第一次登入取暱稱、每人 100 萬虛擬資金、排行榜。

## 執行

需要 Node.js 22.13 以上，沒有其他套件要安裝。

```bash
npm start
```

打開 http://localhost:3000 。測試用 `npm test`。

## 免費部署到 Cloudflare

1. 註冊 [Cloudflare](https://dash.cloudflare.com/sign-up) 免費帳號。
2. 進入 Workers & Pages，選 Create application，再選匯入 Git repository，連結 GitHub 並選 `StockPlay`。
3. 專案名稱填 `stock-sandbox`，部署指令維持 `npx wrangler deploy`，按下部署。
4. 完成後會得到 `stock-sandbox.<你的名稱>.workers.dev` 網址，分享給朋友就能一起玩。

帳號與資產存在 Cloudflare 的永久儲存空間，重新部署不會消失。免費方案每天 10 萬次請求，大約是所有玩家合計 130 小時（1 到 3 倍速）或 55 小時（10、20 倍速）的遊玩時間；超過後會暫停到台灣時間早上 8 點。

## 部署到 Render（付費）

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wayne0901/StockPlay)

1. 按上面的按鈕，登入或註冊 Render。
2. 確認頁面上的方案與費用（一個付費網站服務加 1 GB 磁碟），再按下部署。
3. 完成後 Render 會給一個 `onrender.com` 網址，分享給朋友就能一起玩。

設定寫在 `render.yaml`。之後推送到 `main` 會自動重新部署，帳號與資產保留在磁碟上。

## 部署到其他主機

任何能長時間執行 Node.js 或 Docker 的主機都可以，必要條件：

- **持久磁碟**：帳號與資產存在 `DATA_DIR`（預設 `./data`）的 SQLite 檔。沒有持久磁碟的方案，重啟後資料會消失。
- **只跑一個執行個體**：市場與玩家狀態在記憶體中。
- **HTTPS**：由主機或反向代理提供，並傳送 `X-Forwarded-Proto` 與 `X-Forwarded-For`。

## 規則

- 首次啟動會抓證交所最近收盤價當起始價（抓不到就用內建參考價），之後由程式模擬，每位玩家有自己的市場，可選 1、2、3、5、10、20 倍速或暫停；網頁放在背景仍會繼續（最多補 24 小時），關閉後停止；排行榜共用，分為總資產與每日平均獲利（總損益 ÷ 玩過的交易日數，滿 3 日列入）。
- 1 倍速下 10 分鐘為一個交易日，漲跌幅 10%，依台股升降單位跳動，可買零股。
- 改過 `public/` 的檔案後執行 `npm run stamp` 更新版本碼，玩家開著的舊頁面才會自動重新載入（忘記的話測試會失敗）。
- 市場消息每 75 秒一則（真實時間），影響約持續 2 分鐘，結束後從畫面消失；全部出現過一輪才會重複。內容在 `public/news.js`，插圖由 `public/art.js` 產生。除標示「真實新聞」並附來源者外皆為虛構；真實新聞不會自動更新，需手動增加。
- 自動交易：每檔股票可各自設定低價買進與高價賣出的價格和股數，放在背景時也會執行。
- 買賣不收手續費與證交稅。

## 檔案

- `public/game.js`：市場與下單規則
- `public/stocks.js`：194 家知名公司（含上櫃的全家、寶雅、威剛、寶島科）與 14 檔 ETF（證交所 2026/12/31，名單在 `tools/update-stocks.js`），執行 `node tools/update-stocks.js` 可更新
- `backend.js`：登入、API、儲存
- `worker.js`、`wrangler.jsonc`：Cloudflare 版
- `server.js`：Node 版
- `public/app.js`、`index.html`、`style.css`：畫面
- `preview/`：單機試玩版
