# 網站主程式與路由

```sh
npm ci
npm run build
npm run preview
npm run test:site
```

`npm run build` 從 `data/regions/*/input.json.gz` 找出要建置的區域，以公告的 `regions` 範圍選取唯一規則檔，依序建置區域包、全站索引、`src/site/` 主程式，並照舊重建斗六單檔。一般建置不用原始下載檔或網路，也不新增套件。先在 `.build/` 的獨立暫存目錄完成所有驗證，再複製成品；收錄清單不讀舊輸出目錄中的殘留包。發布時須在整個命令成功後發布完整目錄；跨檔複製並非交易。

預設輸出 `dist/`，可用 `npm run build -- --output-dir /tmp/school-site` 指定另一個輸出目錄；舊單檔同時仍在 `dist/Douliu-TGOS-Map.html` 重建。只需舊單檔時用 `npm run build:legacy`。

預覽預設 `http://127.0.0.1:4173/`；`npm run preview -- --port 4174 --dir /tmp/school-site` 可更改埠與網站目錄。僅監聽 loopback、只提供靜態檔案，不做 API 或路由回退。全國版需 HTTP；舊單檔仍可用 file://。無 service worker。

## 本票範圍

總覽與搜尋仍是外殼（完整功能在 08／09）；區域畫面已遷移離線地圖、四個查詢角度、門牌候選、學校卡、核對、一覽表與 CSV。沿用綠色基本樣式，門牌藍視覺與無障礙在 07。

## 網址契約

- `#/`：`status`、`sort`。
- `#/search?q=...`：還原搜尋文字並載入搜尋所需索引。
- `#/r/<8碼區域>`：`lens`、`q`、`school`、`v`、`n`、`site`、`addr`、`audit`、`focus`、`color`、`layers`、`ledger`、`gen`。

實作入口為 `src/site/route.js` 的 `readRoute()`、`routeURL(route)`、`updateRoute(patch, onChange)`。`patch` 值為字串，null 代表移除；操作成功後呼叫 `onChange` 重畫。只改 color／layers／ledger／audit／status／sort 時 replaceState，其餘選取與查詢 pushState。地圖範圍不在契約內。hashchange 還原上一頁／下一頁；沒有把資料物件寫入 History。

預設值不寫入網址：lens=school、color=primary、ledger=primary、audit=0、status=all、sort=code。layers 依現有單檔預設為 `area,dots,marks,pins,use`；空字串代表全部關閉。focus 以 `<村里代碼>:<鄰號>,<鄰號>` 表示。這些是可供後續區域畫面沿用的序列化格式。

v／n／site／addr／focus 以已載入區域的實際鍵核對，學校代碼以全國登錄核對（可跨區）；找不到時清除該區域參數、replace 回預設並顯示提示。gen 不同單獨顯示資料更新提示，不拒絕仍存在的選取。

## 載入契約

`src/site/data.js` 的 `loadJson(file, formatVersion, current)` 只接受網站相對資產路徑，驗證 HTTP 狀態、JSON、格式版本與本票使用的資料身分／欄位。失敗不快取。成功內容保留在本分頁記憶體；相同資產的併發請求共用一次下載。

`current()` 綁定導覽序號。已過期的回應不更新畫面、網址或快取；搜尋焦點和送出的非同步工作同樣受序號約束。斷網後可回到已載入的區域。重整／重開後離線不在本票範圍。

總覽載入 coverage 與兩層簡化界線；第一次搜尋框焦點或送出搜尋載入 schools／villages／addresses。直接搜尋網址視為一次搜尋；含 school 的區域深連結先依代碼查學校登錄，再只載入學校所在縣市的學區索引。區域包帶入其公告摘要，不載入其他區域的包。

裝置當地日期 8 月 1 日起換學年度；公告學年度較舊才提示過期。TGOS 介接失敗時切回離線圖層；線上圖磚與套疊仍須另外實機查驗。

## 驗證接縫

`test/site-build.cjs` 執行公開建置 CLI，從實際輸出驗證網站、全站索引與全部設定區域；斗六單檔與固定基準核對。`test/site.cjs` 啟動公開 preview CLI，以 HTTP 開啟網站，放行本機資產、攔截其他網路並記錄請求；不用內部狀態或私有函式測試。

瀏覽器測試涵蓋三種路由、預設值、紀錄新增／取代、區域鍵、過期 generation、兩種延遲競態、重試、格式不相容、離線記憶體快取與學年度邊界。首頁預算由實際請求清單逐檔 gzip level 9 加總，限制 500,000 bytes；確認區域包與搜尋索引請求數均為 0。合成乙由既有正式建置測試接縫產生，僅在攔截的測試回應出現。

`npm test` 維持既有回歸接縫（含 file:// 斗六單檔）；`npm run test:site` 單獨驗證網站。兩者都需 Playwright Chromium，可用 `CHROME_PATH` 指定已安裝瀏覽器。TGOS 線上圖磚不在自動測試通過聲明內。


## 區域畫面（06）

`src/site/region-view.js` 接收已載入區域包、公告摘要、URL 參數與選定學校索引，產生區域 UI；`src/site/region-map.js` 只繪製目前區域的官方里界、推估 cell、登記點與校址。村里 MultiPolygon 與洞以 even-odd 遮罩保留。離開畫面時呼叫 `dispose` 釋放 TGOS frame、計時器與事件監聽。

門牌結果依 `addressDistricts` 指定的分支顯示，不在瀏覽器重判公告。學校篩選在門牌層級計算，來源重複列依 `records` 計數；同一登記點可留下部分門牌，地圖僅畫相關登記點的 cell。學校卡與跨區一覽表使用索引的整鄰／屬於／待核對筆數。其他區域只有導覽連結，不載入其資料包。學區地圖範圍按鈕清除較小範圍的篩選，回到該校在目前區域的登記點範圍。

同點點選先列候選，不把第一筆當作答案；點候選後以 `site`＋`addr` 保存。篩選變動清除舊選取，著色、圖層與一覽表學級保留選取；核對變更仍只取代瀏覽紀錄。推估範圍選取以 `focus` 保存，卡中並列國小／國中及切換學區按鈕。

CSV 以 UTF-8 BOM 下載，每列一個登記里鄰，含區域代碼、公告版本、各學級結果與類型、遞迴展開的條件、公告原文與來源參照、來源門牌筆數、位置數與推估色塊狀態。來源依頁碼／列號排序，保留待核對分支與男女結果。其他可選依學級＋代碼去重，保留同校多條公告原文，排除主要結果已列出的學校。

`test/site.cjs` 從 HTTP 畫面、實際下載 CSV 與網路請求驗證斗六情境及真實建置器產生的合成甲／乙。測試攔截 TGOS，僅驗證失敗回退；不代表線上圖磚已驗收。
