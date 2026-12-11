# 臺灣學區里鄰地圖

`taiwan-school-district-map`：以門牌或學校查公告學區，並檢視官方未公告鄰界時的推估範圍。目標擴大至全國，目前資料已收錄雲林縣全縣 20 個鄉鎮市的 115 學年度公告。

開啟 `dist/Douliu-TGOS-Map.html` 即可查詢（目前單檔 **8,520,739 bytes**）。門牌、官方里界、推估鄰界、學區與校址資料都內建在檔案中。TGOS 街道底圖需要網路。

頁面分「學校／門牌／里鄰／核對」四個查詢角度，預設為學校。各角度的條件會疊加，並以地圖左上角的可移除標籤顯示。地圖可依國小學區、國中學區或鄰別著色，推估色塊、門牌點、核對標記、校址與 TGOS 底圖各自可開關。地圖下方的學區里鄰一覽表跟隨選定的學校與里，可下載每列一個登記里鄰的 CSV。

## 在 Codex 接手

在 Windows 桌面版 Codex 新增本機專案，選含本 README、AGENTS.md、package.json 的資料夾。若專案已有其他資料夾，可在「編輯專案」加入此資料夾並設為主要資料夾。使用 CLI 時，在專案根目錄執行 `codex`。可用以下訊息開始新對話：

> 請先閱讀 README.md 與 AGENTS.md，確認斗六市基準版能重建，再一起規劃下一個要驗證的項目。

## 建置與測試

從專案根目錄執行。已在 Windows、Node 26 與 Chrome 驗證。

```sh
npm ci
npm run build
```

`npm run build` 現在一併產生網站外殼、所有已設定區域資料包、全站索引及舊單檔；以 `npm run preview` 在 HTTP 預覽，`npm run test:site` 驗證新網站接縫。區域畫面已遷移地圖、門牌答案、學校卡、核對、一覽表與 CSV；全國搜尋與門牌藍視覺仍在後續票。指令與路由契約見[網站主程式](docs/site-shell.md)。只重建舊單檔改用 `npm run build:legacy`，產生舊單檔 `dist/Douliu-TGOS-Map.html`，只用 Node.js 內建模組，不需安裝套件。區域資料包另以 `npm run build:region` 建置全部 20 區至 `dist/regions/<code>.json`，其幾何驗證使用鎖版 JSTS，先執行 `npm ci`。建置皆從隨附且經 SHA-256 驗證的正規化 gzip 快照離線重建，不需原始檔；區域 CLI 另輸出固定格式的別名預期／實際筆數、統計與學區建置報告（`.build/region-reports/<code>.json`）。`npm run build:region` 與舊單檔共讀[公告規則資料](docs/district-rules.md)；835 個里鄰的學校代碼集合、類型與顯示文字逐項等於舊判讀，社口里第 12 鄰的 129 筆門牌保留南北側待核對分支。正規化輸入、擷取與鍵參照契約見[區域建置說明](docs/region-builder.md)。來源列依完整門牌鍵固定排序，列號不參與；2026-12-11 批准的邊線基準差異與舊單檔相容限制見[順序決策報告](docs/region-order-decision.md)。瀏覽器測試另外需要 Playwright 與 Chromium；匯出測試另依下方「推估鄰界匯出」建立鎖版 GEOS 環境：

```sh
npm ci
npx playwright install chromium
npm test
```

若要用已安裝的 Chrome，可將 `CHROME_PATH` 設為瀏覽器執行檔路徑。測試涵蓋 40 里切換、學區、同址不同里鄰、界外點、地址搜尋、學校搜尋與學區卡、門牌點圖層開關、一覽表國小／國中切換、CSV 下載及 16 所校址。測試接受離線顯示；線上 TGOS 圖磚仍待在可連線環境驗收。

## 全站索引

`npm run build:region` 後執行 `npm run build:indexes`，由 `dist/regions/` 實際存在的資料包產生收錄清單、公告摘要、全國學校登錄、依縣市分檔的學校學區、村里與地址索引。`npm run test:indexes` 驗證公開建置契約，亦納入一般 `npm test`；不修改區域資料包，也不需要原始下載檔或網路。CLI、資產欄位、來源一致性檢查與預算見[全站索引契約](docs/site-indexes.md)。

全國行政快照為 22 縣市、368 鄉鎮市區；村里來源有 7,986 筆圖形紀錄，其中 7,780 筆有名稱、206 筆無名。無名紀錄保留圖形與例外清單，原因為「來源無村里名稱」，不進村里搜尋索引。資料版本分別為縣市 `COUNTY_MOI_1090820`、鄉鎮 `TOWN_MOI_1120317`、村里 `VILLAGE_NLSC_1151126`，URL／日期／SHA 記在 `data/administration/sources.json`。需要重做來源擷取時，另跑 `python3 -I scripts/extract-administration.py`；原始來源測試為 `npm run test:administration:raw`。

斗六地址索引有 384 個街路段、9 個地名（1,173 筆門牌）；學校登錄有全國 3,579 筆校級。斗六舊單檔原 19 所學區相關學校只標 16 所市內校址；全國名錄另包含私校，因此已收錄斗六的校址登錄共 19 筆。全縣收錄後雲林國中為「完整」，東和國中為「不完整：有對不到村里的範圍」。加入區域只更新全站索引，斗六正式包仍符合第 02 票凍結基準。

地址索引全國預算的換算來源固定為戶政司 113 年路名檔（35,224／1,981，來源 SHA 與衍生筆數在 `data/road-counts/`）；雲林已收錄 20／20 區，含排除門牌揭露的真實地址索引 gzip 為 16,867 bytes，全國換算約 299,911 bytes，低於 1 MB。完整首頁大小由網站建置另行量測，TGOS 圖磚仍待實機查驗。

## 目前進度

| 項目 | 2026-12 交接基準 |
|---|---:|
| 官方里界 | 40 里 |
| 門牌筆數（來源紀錄）／門牌鍵數 | 56,579／56,572 |
| 位置數／登記點數 | 45,797／45,850 |
| 完全重複門牌 | 7 組（合併並保留來源紀錄筆數） |
| 資料中出現的里鄰／能繪製色塊 | 835／829 |
| 用於推估的位置 | 44,769 |
| 登記里界外／同座標登記不同里鄰 | 987／52（兩類可重疊） |

里外框採國土測繪中心向量資料，里內以 TWD97 / TM2 121 分帶的門牌平面座標建立泰森多邊形，限 50 公尺半徑，繪圖時再裁切至登記里界。查詢已知地址時依登記里鄰與 115 學年度公告判定學區。社口里第 12 鄰涉及永昌東街南北側，保留待核對提示。門牌筆數一律指來源紀錄筆數；7 組完全重複門牌合併後保留筆數，不與門牌鍵數、位置數或登記點數混用（見[術語表](GLOSSARY.md)）。文化里基準包含 1,269 筆，擴到全市後才發現其中 5 個位置有跨里鄰同址。

## 目錄

| 路徑 | 用途 |
|---|---|
| `data/addresses.json`、`data/villages.json` | 斗六舊版匯出與校址比對使用的來源追溯快照；測試核對與正規化輸入內容相同 |
| `data/regions/`、`scripts/extract-region.py`、`scripts/build-region.cjs` | 雲林 20 區設定、來源清單、正規化 gzip 與區域資料包公開建置入口 |
| `scripts/extract.py` | 從指定版本的縣府 XLSX 與全國 SHP ZIP 擷取斗六市資料 |
| `scripts/build-data.cjs`、`scripts/projection.cjs` | 舊 city-data 相容轉接器與坐標轉換 |
| `data/schools.json` | 19 所學區相關國中小的教育部名錄地址與比對用門牌號 |
| `data/district-rules/yunlin-115/`、`scripts/district-rules/` | 一份公告一個規則檔、固定列號與來源片段；共用學區判讀與交叉檢查 |
| `src/city-schools.js` | 舊單檔讀取共用判讀結果的轉接器，沒有寫死里鄰或校名規則 |
| `scripts/region-builder/compute.cjs` | 共用的同址與界外核對、最近鄰與推估鄰界幾何 |
| `scripts/school-sites.cjs` | 將名錄校址對到唯一門牌座標；對不到或多筆時建置失敗 |
| `src/city-app.js`、`src/tgos-*`、`src/head.html`、`src/body.html` | 查詢、地圖、TGOS 介接、樣式與頁面文案 |
| `scripts/render.cjs` | HTML 組裝，填入無色塊鄰與市外學校清單 |
| `test/` | 文化里對照資料及全市瀏覽器測試 |

## 資料版本

- 雲林縣民政處「雲林縣門牌座標資料」，115/09/01 分檔 01、02；斗六戶政代碼為 1000901。[官方來源](https://opendata.yunlin.gov.tw/OpenDataContent.aspx?n=8350&s=1788)
- 國土測繪中心「村里界圖（TWD97 經緯度）」，VILLAGE_NLSC_1151126，斗六市代碼 10009010。[官方來源](https://data.gov.tw/dataset/7438)
- 雲林縣教育處 115 學年度學區劃分表，115/01/19 修正版。[官方來源](https://education.ylc.edu.tw/News_Content.aspx?n=1334&s=355382)
- 教育部統計處「國民小學名錄」115 學年（[e1_new.csv](https://stats.moe.gov.tw/files/school/115/e1_new.csv)，[資料集](https://data.gov.tw/dataset/6087)）與「國民中學名錄」取 115 學年列（[j1_new.csv](https://stats.moe.gov.tw/files/opendata/j1_new.csv)，[資料集](https://data.gov.tw/dataset/6088)），2026-12-09 擷取。規則另核對教育部[附設國中部名錄](https://data.gov.tw/dataset/28590)的 115 學年列；三份名錄 2026-12-11 的 URL、SHA-256 與經審查欄位記在公告規則檔。16 所斗六市內學校依名錄地址對到唯一門牌座標；重光國小（斗南鎮）、東和國中（古坑鄉）、林內國中（林內鄉）在斗六舊單檔不標校址，全站索引已取得這三所校址。公誠國小名錄寫鎮北里，同址門牌登記為公誠里第 19 鄰，學校卡兩者並列。
- TGOS MAP API Lite 推廣版。[官方說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro)

若要重做這一版的正規化輸入，依[區域建置說明](docs/region-builder.md#擷取與來源追溯)把官方原始檔放在 repo 外的獨立快取目錄，再執行 `python3 -I scripts/extract-region.py --config data/regions/10009010/config.json`。來源檔 SHA-256 不符即停止；相同快照重做的 gzip 位元組固定。舊 `scripts/extract.py` 僅保留給既有匯出來源快照的重做。更新年度時一併核對 SHP 檔名、學區規則、校址名錄、地圖內文與測試基準。

含規則的斗六正式資料包為 16,517,588 bytes，gzip level 9 為 **2,983,581 bytes**，區域預算為 **1,000,000,000 bytes**。凍結的正式資料包 SHA、generation 與新單檔 SHA 見 [正式基準](test/fixtures/douliu-region-package.json)。公告已轉寫 194／194 列，全部 351 個來源片段核銷完成。雲林來源門牌 288,548 筆、有效收錄 288,547 筆；古坑 1 筆鄰為 0 以明列來源排除清單保留原文與原因。樟湖村國小 1–8 鄰共 172 筆依公告缺漏宣告顯示「公告未載明」。392 個具名村里進區域資料包，2 個未編定圖形保留於全站資產。

目前優先待驗的是 TGOS 圖磚、地圖拖曳後套疊是否對齊，以及社口里第 12 鄰道路兩側的官方判定。

## 鄰別推估比較實驗

`npm run experiment:boundaries` 使用隨附的門牌與里界快照重跑兩組五折空間留出實驗，輸出 JSON 明細及 Markdown 摘要到 `experiments/results/`。`npm run test:boundaries` 可單獨驗證實驗規則及現行 50 公尺色塊的一致性。實驗比較未知位置的鄰別推估，詳細設定、結果與限制見[留出實驗說明](docs/boundary-experiment.md)及[結果表](experiments/results/boundary-experiment.md)。

臺北官方鄰界對照另用 `npm run experiment:taipei` 從外部官方快取重跑，`npm run test:taipei` 驗證其 Python 契約；兩者沿用下節的鎖版環境與 `DOULIU_GEOJSON_PYTHON`。來源、比對方法及歷史方法紀錄見[臺北報告](experiments/results/taipei-official-comparison.md)。

## 推估鄰界匯出

HTML 原建置只使用 Node，維持原方式。GeoJSON 匯出另外使用鎖版 Python／GEOS，首次安裝需要套件網路；安裝完成後可離線重跑。此次測試環境為 Python 3.10.12、Shapely 2.1.2／GEOS 3.13.1、pyproj 3.7.1／PROJ 9.5.1，以及 Node 24.14.0。工作程式會拒絕不符鎖版的原生引擎。

Linux／WSL 從專案根目錄設定：

```sh
npm ci
python3 -m venv --without-pip .build/geojson-venv
python3 -m pip --python .build/geojson-venv/bin/python install -r scripts/estimated-neighborhoods/requirements.txt
npm run export:neighborhoods
npm run test:neighborhoods
```

若 Python 支援一般 venv／ensurepip，也可用 `python3 -m venv .build/geojson-venv`，再用該環境的 Python 執行 `-m pip install -r scripts/estimated-neighborhoods/requirements.txt`。Windows 預設解譯器位置為 `.build/geojson-venv/Scripts/python.exe`；Linux／WSL 為 `.build/geojson-venv/bin/python`。已有相同鎖版環境時可設定 `DOULIU_GEOJSON_PYTHON` 指向其 Python，不會自動改用未鎖版的系統套件。首次設定後，正式命令及測試不需網路；PROJ network 固定關閉。

無里鄰選項時匯出全市到 `dist/douliu-estimated-neighborhoods.geojson`。單鄰仍使用同一入口，預設另存且保護全市正式成品：

```sh
npm run export:neighborhoods -- --village 文化里 --neighborhood 1
npm run export:neighborhoods -- --output /tmp/douliu-export/douliu-estimated-neighborhoods.geojson
npm run test:neighborhoods:citywide
```

命令先沿用原建置器重建 `.build/city-data.json`。CLI 只接受固定快照，不接受自訂 input；未知里名、未登記鄰號或無效 cell 契約會停止並定位。835 個登記鍵逐一列於 manifest，有面結果與 omitted 互斥且完備。無種子記 `no_seed`；有種子但裁後無正面積記 `no_positive_area_after_clip`。六個無種子鄰為虎溪里 26、仁愛里 18／19／20、榴北里 9、嘉東里 9。829 是本版有種子的輸入核對數，不是硬編成功 Feature 數。

2026-12-09 使用者批准 `metric-grid-1e-6-v1`：依原精度種子重建 cell、逐格裁到**原始公分量化顯示里界**、同鄰聯集後，才以 GEOS `set_precision(..., 0.000001 m, mode=valid_output)` 正規化。原始圖形仍完整保存；格網可合併部件或消除極細洞／縫，差異報告逐鄰揭露部件、洞、雙向面積差、獨立對稱差、量測殘差及被移除邊界距離。raw→normalized 不宣稱所有邊界只移動 1 微米。此政策不改來源泰森模型、門牌登記或公告學區，也不授權其他修補。詳見[正式規格](docs/estimated-neighborhood-geojson-spec.md#approved-precision-policy)及[決策證據](.scratch/estimated-neighborhood-geojson/02-precision-decision.md)。

每次發布伴隨三份內容定址、不可變的附檔：raw EPSG:3826 米制 JSON、normalized 米制 JSON、全量逐鄰差異報告。米制 JSON 不是 RFC 7946 GeoJSON。它們放在主檔旁的 `douliu-estimated-neighborhood-artifacts/<generation-id>/`；GeoJSON metadata 記相對路徑、SHA-256 與來源快照 SHA。搬移成品時須連同這個附檔目錄一起搬移。檔內不含目前時間、效能量測或機器路徑，相同快照、設定與鎖版工具可重現相同位元組。

正式 GeoJSON 使用 `[經度, 緯度]`、WGS 84 CRS84 與完整雙精度，明示「推估鄰界」、50 公尺泰森方法、種子數、格網政策與差異摘要。輸出座標仍用鎖版 proj4 的固定 TM2 121 反投影加 EPSG:3830 零平移近似；名義精度 1 m，與數值回轉誤差分開記錄。長邊決定性加密後，publisher 重新讀取實際暫存位元組，用 JSTS 檢查有效性，沿最終經緯直線按 10 m 弦長／0.0001 m 弦差取樣回投影，再以 GEOS 核對 normalized metric 的部件、洞、覆蓋與原始里界殘留。原 0.001 m 等數值容差只約束 normalized→GeoJSON。

raw／normalized 量測副本先經 WKB 重讀清除 precision model，分列 world 與共同原點精確平移的量值與 partition 殘差；平移只改善量測條件，不改附檔圖形或格網政策。全市品質面積是逐里加總，異鄰交疊採 multiplicity excess（k 重覆蓋計 k−1 份），不把不同里的圖形重分配。

附檔先寫入並驗證，主 GeoJSON 最後以同目錄暫存檔原子替換；失敗保留舊主檔及其可解析附檔。未引用但完整的內容定址附檔可供重試／追溯；暫存檔會清理。公開入口 `buildMetricInventory(cityData, selection, sources)` 批次產生米制盤點，`buildFeatureCollection(cityData, selection, sources, prepared)` 只組裝 collection，`runExport({ selection, outputPath })` 負責固定來源與發布。原 `buildNeighborhoodGeometry(group, neighborhood)` 與未提供 prepared 的 collection 保留 strict 合成／回歸入口。 `publishCollection`／`writeCollection` 另要求獨立的可信 `{ cityData, selection, sources }`；正規化發布再提供完整 `inventory`，只傳 geometry Map 不足以驗證來源、逐鍵盤點與三份附檔。發布器在 I/O 前複製必要契約，並在最終位元組幾何回驗後核對來源檔及附檔的實際 SHA-256，再替換主檔。

本版實際輸出 829 筆 Feature（313 Polygon／516 MultiPolygon）、2,833 部件及 5,284 洞；835 登記鍵由 829 有面鍵與 6 個無種子鍵核銷。有種子卻裁後無面的鍵為 0。型別按部件數正規化：單一部件輸出 Polygon，即使 GEOS 原回傳單部件 MultiPolygon。實測與交付雜湊見 [02 驗證](.scratch/estimated-neighborhood-geojson/02-validation.md)及[交付清單](.scratch/estimated-neighborhood-geojson/02-delivery.json)。文化里 1 鄰示例及其三份小附檔隨 Git 保留；全市主檔與大型附檔為忽略的本機產物。

全市獨立驗收入口為 `npm run audit:neighborhoods`，公開 CLI 從原始 city-data 重算 raw／normalized 參考並核對實際 GeoJSON 及全部附檔。完整逐鄰、逐里與真正全市空間聯集報告在 `.build/neighborhood-audit/validation.json` 與相鄰 Markdown；可用 `npm run test:neighborhoods:audit` 重跑故障注入。重型驗收未併入一般 `npm test`，依賴、重跑方式與量測限制見[獨立驗收說明](docs/independent-neighborhood-audit.md)。[04 工作票](.scratch/estimated-neighborhood-geojson/issues/04-citywide-validation.md)的獨立審查與必要修正已完成，最終程式碼／來源／附檔校驗及重驗結果見[審查修正紀錄](.scratch/estimated-neighborhood-geojson/review-fixes.md)。TGOS 線上圖磚仍待實機查驗。
