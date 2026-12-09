# 斗六市里鄰與學區地圖

開啟 `dist/Douliu-TGOS-Map.html` 即可查詢。門牌、官方里界、推估鄰界與學區資料都內建在檔案中。TGOS 街道底圖需要網路。

## 在 Codex 接手

在 Windows 桌面版 Codex 新增本機專案，選含本 README、AGENTS.md、package.json 的資料夾。若專案已有其他資料夾，可在「編輯專案」加入此資料夾並設為主要資料夾。使用 CLI 時，在專案根目錄執行 `codex`。可用以下訊息開始新對話：

> 請先閱讀 README.md 與 AGENTS.md，確認斗六市基準版能重建，再一起規劃下一個要驗證的項目。

## 建置與測試

從專案根目錄執行。已在 Windows、Node 26 與 Chrome 驗證。

```sh
npm run build
```

建置只使用 Node.js 內建模組及隨附的斗六市資料快照。產物為 `dist/Douliu-TGOS-Map.html`。瀏覽器測試另外需要 Playwright 與 Chromium：

```sh
npm install
npx playwright install chromium
npm test
```

若要用已安裝的 Chrome，可將 `CHROME_PATH` 設為瀏覽器執行檔路徑。測試涵蓋 40 里切換、學區、同址不同里鄰、界外點與地址搜尋。測試接受離線顯示；線上 TGOS 圖磚仍待在可連線環境驗收。

## 目前進度

| 項目 | 2026-12 交接基準 |
|---|---:|
| 官方里界 | 40 里 |
| 門牌紀錄／不重複座標 | 56,579／45,797 |
| 資料中出現的里鄰／能繪製色塊 | 835／829 |
| 用於推估的位置 | 44,769 |
| 登記里界外／同座標登記不同里鄰 | 987／52（兩類可重疊） |

里外框採國土測繪中心向量資料，里內以 TWD97 / TM2 121 分帶的門牌平面座標建立泰森多邊形，限 50 公尺半徑，繪圖時再裁切至登記里界。查詢已知地址時依登記里鄰與 115 學年度公告判定學區。社口里第 12 鄰涉及永昌東街南北側，保留待核對提示。文化里基準包含 1,269 筆，擴到全市後才發現其中 5 個位置有跨里鄰同址。

## 目錄

| 路徑 | 用途 |
|---|---|
| `data/addresses.json`、`data/villages.json` | 斗六市門牌原欄位與 40 里經緯度外框的輸入快照 |
| `scripts/extract.py` | 從指定版本的縣府 XLSX 與全國 SHP ZIP 擷取斗六市資料 |
| `scripts/build-data.cjs`、`scripts/projection.cjs` | 坐標轉換、同址與界外核對、鄰界幾何 |
| `src/city-schools.js` | 國中小學區規則 |
| `src/city-app.js`、`src/tgos-*`、`src/head.html` | 查詢、地圖、TGOS 介接與樣式 |
| `scripts/render.cjs` | HTML 組裝、頁面文案與資料說明 |
| `test/` | 文化里對照資料及全市瀏覽器測試 |

## 資料版本

- 雲林縣民政處「雲林縣門牌座標資料」，115/09/01 分檔 01，鄉鎮市區代碼 1000901。[官方來源](https://opendata.yunlin.gov.tw/OpenDataContent.aspx?n=8350&s=1788)
- 國土測繪中心「村里界圖（TWD97 經緯度）」，VILLAGE_NLSC_1151126，斗六市代碼 10009010。[官方來源](https://data.gov.tw/dataset/7438)
- 雲林縣教育處 115 學年度學區劃分表，115/01/19 修正版。[官方來源](https://education.ylc.edu.tw/News_Content.aspx?n=1334&s=355382)
- TGOS MAP API Lite 推廣版。[官方說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro)

若要重做這一版的輸入快照，從專案根目錄執行 `python scripts/extract.py "<門牌01.xlsx>" "<村里界經緯度.zip>"`。更新年度時一併核對 SHP 檔名、學區規則、地圖內文與測試基準。

目前優先待驗的是 TGOS 圖磚、地圖拖曳後套疊是否對齊，以及社口里第 12 鄰道路兩側的官方判定。

## 鄰別推估比較實驗

`npm run experiment:boundaries` 使用隨附的門牌與里界快照重跑兩組五折空間留出實驗，輸出 JSON 明細及 Markdown 摘要到 `experiments/results/`。`npm run test:boundaries` 可單獨驗證實驗規則及現行 50 公尺色塊的一致性。實驗比較未知位置的鄰別推估，詳細設定、結果與限制見[留出實驗說明](docs/boundary-experiment.md)及[結果表](experiments/results/boundary-experiment.md)。

## 單一里鄰推估界匯出

安裝鎖版建置依賴後，可用隨附快照離線匯出指定正式里名與鄰號：

```sh
npm ci
npm run export:neighborhoods -- --village 文化里 --neighborhood 1
npm run test:neighborhoods
```

命令先沿用原建置器重建 `.build/city-data.json`，輸出 `dist/douliu-estimated-neighborhood-文化里-1.geojson`。可用 `--output <檔案路徑>` 另存；單鄰命令保留全市正式成品 `dist/douliu-estimated-neighborhoods.geojson`。CLI 只讀固定重建檔，不接受自訂輸入。未知里名與未登記鄰號會失敗；無種子或裁後無正面積時，寫入空 FeatureCollection，並在訊息與 metadata 記錄原因。

成品採 `[經度, 緯度]`、WGS 84 CRS84、完整雙精度 JSON，標示「推估鄰界」、50 公尺泰森方法、來源 cell 數、快照校驗碼與匯出範圍。範圍重現原畫面的公分量化顯示里界；種子保留原精度。座標操作固定為 TM2 121 反投影加 EPSG:3830 零平移近似，名義精度 1 m，與數值回轉誤差分開看待。這些圖形供研究查核，門牌查詢及學區仍依登記與公告。

幾何入口 `buildNeighborhoodGeometry(group, neighborhood)` 回傳 EPSG:3826 MultiPolygon 陣列、種子數及逐 cell 分流索引；非法契約或自交會停止並定位。`buildFeatureCollection(cityData, selection, sources)` 接收明示來源資訊且不寫檔；CLI 的 `runExport({ selection, outputPath })` 負責固定快照來源與成品寫入。幾何、collection、發佈層分開。發佈入口 `publishCollection(outputPath, collection, { cityData })` 以原始米制資料回驗最終位元組，檢查有效性、部件／洞與對應覆蓋，再用同目錄唯一暫存檔原子替換成品；失敗保留上一版。固定 UTF-8、鍵序、Unicode 碼點里序、數字鄰序與環／部件序，成品不含執行時間或機器路徑。鎖版 JSTS 2.12.1 僅作有效性檢查；此次以 Node 24.14.0 執行，同步載入其 ES modules。

長邊依原米制線段決定性加密，成品經緯直線再以 10 m 弦長及 0.0001 m 弦差細分回驗，接近容差時繼續細分，超過上限即失敗。正面積小島或洞因縮位而消失會阻止發布，不作吸附、刪洞或其他修補。文化里 1 鄰連續兩次離線匯出 SHA-256 一致，詳見 [03 驗證](.scratch/estimated-neighborhood-geojson/03-validation.md)。目前完成單鄰研究輸出、固定序列化與安全替換；全市盤點及全市獨立驗收依[工作票](.scratch/estimated-neighborhood-geojson/spec.md)續辦。
