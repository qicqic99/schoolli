# 臺灣學區里鄰地圖

`taiwan-school-district-map`：以門牌或學校查公告學區，並檢視官方未公告鄰界時的推估範圍。目標擴大至全國，目前資料已收錄雲林縣全縣 20 個鄉鎮市的 115 學年度公告。

全國網站以 HTTP 提供：執行 `npm run build`、`npm run preview`，開啟 `http://127.0.0.1:4173/`，根目錄為全國總覽，可搜尋地址、學校或村里；區域入口 `#/r/<區域代碼>` 預設學校角度。已載入資料可在同一分頁斷網後繼續使用；沒有 service worker，不保證重整或重開後離線可用，不支援 file://。

斗六離線版可直接開啟 `dist/Douliu-TGOS-Map.html`（**8,520,739 bytes**），內建斗六門牌、官方里界、推估鄰界、學區與校址。此單檔繼續建置與測試，直到另一份規格提供替代離線交付；全國版達成功能等價不會自動停用它。兩種交付的 TGOS 街道底圖都需要網路，線上圖磚仍待實機查驗。

全國網站分「學校／門牌／村里／核對」四個查詢角度，預設為學校；舊斗六單檔保留原有「里鄰」角度名稱。各角度的條件會疊加，並以地圖左上角的可移除標籤顯示。地圖可依國小學區、國中學區或鄰別著色，推估色塊、門牌點、核對標記、校址與 TGOS 底圖各自可開關。地圖下方的學區里鄰一覽表跟隨選定的學校與里，可下載每列一個登記里鄰的 CSV。選定學校時，校址以深藍圖釘與琥珀環置頂，學區外以中性灰淡化；學區聯集外框表示選定推估範圍，並非官方界線。村里名保留白色描邊，放大至每個 CSS 像素代表 4 公尺以下才顯示推估鄰界與學區內（或選定村里內）的鄰號；跨區校址一併納入視窗。

頂欄麵包屑可展開同層篩選；縣市層提供「鄉鎮市／學校」逐層清單，鄉鎮列可直接進入區域。學校分頁使用 `list=schools`，只取代瀏覽紀錄，首次開啟才下載公告摘要；學校數在摘要載入後顯示。區域學校清單分國小／國中、附本區里鄰數，村里清單可再選鄰。清單篩選不寫入網址、不載入全國搜尋索引；選定縣市、區域、學校、村里及鄰新增瀏覽紀錄。學校範圍限公告引用且在本區有里鄰或校址者，只有校址的私校仍由全國搜尋查閱。手機麵包屑顯示上一層與目前層；清單在搜尋與查詢角度下方。五種階層清單共用整列可點的緊湊樣式，補充資訊同列靠右、群組標題黏在捲動區頂端；選定村里會自動捲入可見範圍，鄰號緊接該列之下，清單高度隨視窗可用空間調整。

## 在 Codex 接手

在 Windows 桌面版 Codex 新增本機專案，選含本 README、AGENTS.md、package.json 的資料夾。若專案已有其他資料夾，可在「編輯專案」加入此資料夾並設為主要資料夾。使用 CLI 時，在專案根目錄執行 `codex`。可用以下訊息開始新對話：

> 請先閱讀 README.md 與 AGENTS.md，確認斗六市基準版能重建，再一起規劃下一個要驗證的項目。

## 建置與測試

從專案根目錄執行。此次全國版驗證環境為 Linux、Node 24.14.0 與 Playwright Chromium；既有 Windows 單檔紀錄不代表全國版已完成 Windows 實機驗收。

```sh
npm ci
npm run build
npm run preview
```

`npm run build` 現在一併產生全國網站、所有已設定區域資料包、全站索引及舊單檔；以 `npm run preview` 在 HTTP 預覽，`npm run test:site` 驗證新網站接縫。網站已完成全國總覽與搜尋、門牌藍視覺、區域地圖／門牌答案／學校卡／核對／一覽表／CSV，以及手機底部答案卡。指令與路由契約見[網站主程式](docs/site-shell.md)。只重建舊單檔改用 `npm run build:legacy`，產生舊單檔 `dist/Douliu-TGOS-Map.html`，只用 Node.js 內建模組，不需安裝套件。區域資料包另以 `npm run build:region` 建置全部 20 區至 `dist/regions/<code>.json`，其幾何驗證使用鎖版 JSTS，先執行 `npm ci`。建置皆從隨附且經 SHA-256 驗證的正規化 gzip 快照離線重建，不需原始檔；區域 CLI 另輸出固定格式的別名預期／實際筆數、統計與學區建置報告（`.build/region-reports/<code>.json`）。`npm run build:region` 與舊單檔共讀[公告規則資料](docs/district-rules.md)；835 個里鄰的學校代碼集合、類型與顯示文字逐項等於舊判讀，社口里第 12 鄰的 129 筆門牌保留南北側待核對分支。正規化輸入、擷取與鍵參照契約見[區域建置說明](docs/region-builder.md)。來源列依完整門牌鍵固定排序，列號不參與；2026-12-11 批准的邊線基準差異與舊單檔相容限制見[順序決策報告](docs/region-order-decision.md)。瀏覽器測試另外需要 Playwright 與 Chromium；匯出測試另依下方「推估鄰界匯出」建立鎖版 GEOS 環境：

```sh
npm ci
npx playwright install chromium
npm test
```

若要用已安裝的 Chrome，可將 `CHROME_PATH` 設為瀏覽器執行檔路徑。既有單檔測試涵蓋 40 里切換、學區、同址不同里鄰、界外點、地址搜尋、學校搜尋與學區卡、門牌點圖層開關、一覽表國小／國中切換、CSV 下載及 16 所校址。測試接受離線顯示；線上 TGOS 圖磚仍待在可連線環境驗收。

## 驗證指令與基準

新功能沿用兩個接縫：公開建置 CLI／產物，以及 HTTP 瀏覽器操作／請求。既有匯出、邊界實驗與 file:// 單檔回歸另保留；`npm test` 不會代跑網站 HTTP 套件。

```sh
npm run build
npm run build:legacy
npm run build:region
npm run build:indexes
npm run test:site
npm run test:yunlin
npm test
npm run test:taipei
```

2026-12-11 在本版程式重跑：四項建置成功（20 區），`test:site` **80/80**（建置 CLI 1、HTTP 79）、`test:yunlin` **25/25**、`test:indexes` **29/29**、`test:rules` **39/39**；`npm test` **142/142**、邊界實驗 **7/7**、舊單檔三段離線瀏覽器流程通過。`test:taipei` **15/15** 為第 13 票的既有驗證，本輪審查修正未重跑臺北實驗。匯出相關測試需要下節的鎖版 Python 環境，可用 `DOULIU_GEOJSON_PYTHON` 指定；瀏覽器可用 `CHROME_PATH` 指定。詳細執行證據見[最終審查修正紀錄](.scratch/nationwide-ui/review-fixes-final.md)；臺北既有驗證見 [13 Comments](.scratch/nationwide-ui/issues/13-docs-sync.md#comments)。臺北完整實驗、重型 GeoJSON 獨立稽核及原始來源擷取另有命令，未包含於此一般回歸。

2026-12-12 階層導覽設計修正整合地圖效能與選校呈現後，`npm run test:site` **94/94**（建置 CLI 1、HTTP 93）通過，`npm run test:yunlin` **30/30**、`npm test` **142/142**、邊界實驗 **7/7** 與舊單檔三段離線瀏覽器流程通過；其中 12 個新測試驗證清單列布局、目前項目可見性、麵包屑、逐層清單、延後載入、歷史、鍵盤、手機與對比。

斗六單檔重建後與 Git 版本逐位元組相同，SHA-256 `91566468039fd77055046b995c8ebf7e702225aa350fbf3533afb82fcb3c8efe`；正式區域包 SHA-256 `d689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939`，仍符合[凍結基準](test/fixtures/douliu-region-package.json)。歷史票的測試數與早期格式雜湊只適用於當時提交，不作目前基準。自動瀏覽器測試攔截外部網路，**TGOS 線上圖磚與實際套疊尚未實機查驗**。

## 全站索引

`npm run build:region` 後執行 `npm run build:indexes`，由 `dist/regions/` 實際存在的資料包產生收錄清單、公告摘要、全國學校登錄、依縣市分檔的學校學區、村里與地址索引。`npm run test:indexes` 驗證公開建置契約，亦納入一般 `npm test`；不修改區域資料包，也不需要原始下載檔或網路。CLI、資產欄位、來源一致性檢查與預算見[全站索引契約](docs/site-indexes.md)。

全國行政快照為 22 縣市、368 鄉鎮市區；村里來源有 7,986 筆圖形紀錄，其中 7,780 筆有名稱、206 筆無名。無名紀錄保留圖形與例外清單，原因為「來源無村里名稱」，不進村里搜尋索引。資料版本分別為縣市 `COUNTY_MOI_1090820`、鄉鎮 `TOWN_MOI_1120317`、村里 `VILLAGE_NLSC_1151126`，URL／日期／SHA 記在 `data/administration/sources.json`。需要重做來源擷取時，另跑 `python3 -I scripts/extract-administration.py`；原始來源測試為 `npm run test:administration:raw`。

斗六地址索引有 384 個街路段、9 個地名（1,173 筆門牌）；學校登錄有全國 3,579 筆校級。斗六舊單檔原 19 所學區相關學校只標 16 所市內校址；全國名錄另包含私校，因此已收錄斗六的校址登錄共 19 筆。全縣收錄後雲林國中為「完整」，東和國中為「不完整：有對不到村里的範圍」。加入區域只更新全站索引，斗六正式包仍符合第 02 票凍結基準。

地址索引全國預算的換算來源固定為戶政司 113 年路名檔（35,224／1,981，來源 SHA 與衍生筆數在 `data/road-counts/`）；雲林已收錄 20／20 區，含排除門牌揭露的真實地址索引 gzip 為 16,867 bytes，全國換算約 299,911 bytes，低於 1 MB。首頁首次載入依實際 HTTP 請求核對：34 個非字型資產逐檔 gzip level 9 合計 **333,094 bytes**，低於 500,000 bytes；區域包與搜尋索引請求均為 0。字型 CSS 計入，woff2 與 TGOS 不計入此預算。TGOS 圖磚仍待實機查驗。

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
| `scripts/school-sites.cjs` | 斗六舊單檔的固定校址比對；全國校址狀態與對照契約見 [全站索引](docs/site-indexes.md#全縣校址與排除門牌契約) |
| `src/site/`、`scripts/build-site.cjs`、`scripts/site-fonts.cjs` | 全國網站、三種路由、門牌藍樣式與隨站字型；視覺契約見 [DESIGN.md](DESIGN.md) |
| `src/city-app.js`、`src/tgos-*`、`src/head.html`、`src/body.html` | 查詢、地圖、TGOS 介接、樣式與頁面文案 |
| `scripts/render.cjs` | HTML 組裝，填入無色塊鄰與市外學校清單 |
| `test/` | 文化里對照資料及全市瀏覽器測試 |

## 資料版本

- 雲林縣民政處「雲林縣門牌座標資料」，115/09/01 分檔 01、02；斗六戶政代碼為 1000901。[官方來源](https://opendata.yunlin.gov.tw/OpenDataContent.aspx?n=8350&s=1788)
- 國土測繪中心「村里界圖（TWD97 經緯度）」，VILLAGE_NLSC_1151126，斗六市代碼 10009010。[官方來源](https://data.gov.tw/dataset/7438)
- 雲林縣教育處 115 學年度學區劃分表，115/01/19 修正版。[官方來源](https://education.ylc.edu.tw/News_Content.aspx?n=1334&s=355382)
- 教育部統計處「國民小學名錄」115 學年（[e1_new.csv](https://stats.moe.gov.tw/files/school/115/e1_new.csv)，[資料集](https://data.gov.tw/dataset/6087)）與「國民中學名錄」取 115 學年列（[j1_new.csv](https://stats.moe.gov.tw/files/opendata/j1_new.csv)，[資料集](https://data.gov.tw/dataset/6088)），2026-12-09 擷取。規則另核對教育部[附設國中部名錄](https://data.gov.tw/dataset/28590)的 115 學年列；三份名錄 2026-12-11 的 URL、SHA-256 與衍生欄位記在 `data/school-directory/moe-115/`，公告規則檔參照該快照。16 所斗六市內學校依名錄地址對到唯一門牌座標；重光國小（斗南鎮）、東和國中（古坑鄉）、林內國中（林內鄉）在斗六舊單檔不標校址，全站索引已取得這三所校址。公誠國小名錄寫鎮北里，同址門牌登記為公誠里第 19 鄰，學校卡兩者並列。
- TGOS MAP API Lite 推廣版。[官方說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro)

### 來源與雜湊追溯

以下是本版原始來源檔 SHA-256，與正規化 gzip 或建置產物雜湊不同。本次直接核對 repo 外快取的原始檔；一般建置只讀正規化快照，不需這些原檔。

| 來源 | 版本／日期 | SHA-256 |
| --- | --- | --- |
| 雲林門牌分檔 01 | 115/09/01 分檔 01 | `3c58d6088c21fdbf428021ce2ef88e173a546dace7189e8528b94fd9a9ff3160` |
| 雲林門牌分檔 02 | 115/09/01 分檔 02 | `116ef5d86c64dce204849fc700c62213e8e68d2bb9a5c8ef33e4f470c7a64d98` |
| 全國縣市界 | COUNTY_MOI_1090820 | `0c6fca34a92b92ef3e9a41957e403cb89e814bb64942ca7c7e51c746f913d49d` |
| 全國鄉鎮市區界 | TOWN_MOI_1120317 | `e028e5a750eee48cf7913330655e5e5c5bb1f176868fbd0afdfc661fca60557c` |
| 全國村里界 | VILLAGE_NLSC_1151126 | `7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb` |
| 雲林學區公告 | 115 學年度／2026-01-19 修正版 | `2f509fed3ded76ffab91a8012a5c1c5bd04e2b5b2de917809499ff829ca1010a` |
| 北港新街里附件 | 2026-01-01 起調整鄰別 | `b99802287ea2850236a338f036e74114c831b3fdb0d79bffac3eecd7132e25a3` |

每個區域的來源 URL、檔名、來源／下載日期、原檔 SHA 記於 `data/regions/<code>/config.json`；同目錄 `input-manifest.json` 記正規化 gzip 的 SHA 與長度，建置時逐一驗證。全部區域共用上述村里與公告版本，門牌分檔依下表；兩份分檔不能當作不同日期。全站行政來源見 [sources.json](data/administration/sources.json)，正規化快照雜湊見 [input-manifest.json](data/administration/input-manifest.json)；教育部 115 學年三份名錄的原檔來源／SHA 見[名錄來源清單](data/school-directory/moe-115/sources.json)，公告與北港附件見[規則檔](data/district-rules/yunlin-115/rules.json)。全國路名預算來源見 [data/road-counts/](data/road-counts/)。

| 區域設定（同目錄含輸入 manifest） | 門牌分檔 |
| --- | --- |
| [10009010 斗六市](data/regions/10009010/config.json) | 01 |
| [10009020 斗南鎮](data/regions/10009020/config.json) | 01 |
| [10009030 虎尾鎮](data/regions/10009030/config.json) | 01 |
| [10009040 西螺鎮](data/regions/10009040/config.json) | 01 |
| [10009050 土庫鎮](data/regions/10009050/config.json) | 01 |
| [10009060 北港鎮](data/regions/10009060/config.json) | 01 |
| [10009070 古坑鄉](data/regions/10009070/config.json) | 01 |
| [10009080 大埤鄉](data/regions/10009080/config.json) | 01 |
| [10009090 莿桐鄉](data/regions/10009090/config.json) | 01 |
| [10009100 林內鄉](data/regions/10009100/config.json) | 01 |
| [10009110 二崙鄉](data/regions/10009110/config.json) | 02 |
| [10009120 崙背鄉](data/regions/10009120/config.json) | 02 |
| [10009130 麥寮鄉](data/regions/10009130/config.json) | 02 |
| [10009140 東勢鄉](data/regions/10009140/config.json) | 02 |
| [10009150 褒忠鄉](data/regions/10009150/config.json) | 02 |
| [10009160 臺西鄉](data/regions/10009160/config.json) | 02 |
| [10009170 元長鄉](data/regions/10009170/config.json) | 02 |
| [10009180 四湖鄉](data/regions/10009180/config.json) | 02 |
| [10009190 口湖鄉](data/regions/10009190/config.json) | 02 |
| [10009200 水林鄉](data/regions/10009200/config.json) | 02 |

教育部衍生名錄快照 SHA-256 為 `f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae`，含 3,579 筆校級；雲林 197 筆中 179 筆校址已對應、18 筆未對應。全站資產由實際區域包重建；`build:indexes` 標準輸出列每份資產的 SHA／bytes／gzip bytes，`coverage.json` 列各區域包的來源版本、SHA 與 generation。建置契約版本為區域輸入 v1、區域資料包 v2／`region-builder-v2`、全站索引 v1。不同層的雜湊不可互換。

若要重做這一版的正規化輸入，依[區域建置說明](docs/region-builder.md#擷取與來源追溯)把官方原始檔放在 repo 外的獨立快取目錄，再執行 `python3 -I scripts/extract-region.py --config data/regions/10009010/config.json`。來源檔 SHA-256 不符即停止；相同快照重做的 gzip 位元組固定。舊 `scripts/extract.py` 僅保留給既有匯出來源快照的重做。更新年度時一併核對 SHP 檔名、學區規則、校址名錄、地圖內文與測試基準。

含規則的斗六正式資料包為 16,517,588 bytes，gzip level 9 為 **2,983,581 bytes**，區域預算為 **1,000,000,000 bytes**。凍結的正式資料包 SHA、generation 與新單檔 SHA 見 [正式基準](test/fixtures/douliu-region-package.json)。公告已轉寫 194／194 列，全部 351 個來源片段核銷完成。雲林來源門牌 288,548 筆、有效收錄 288,547 筆；古坑 1 筆鄰為 0 以明列來源排除清單保留原文與原因。樟湖村國小 1–8 鄰共 172 筆依公告缺漏宣告顯示「公告未載明」。392 個具名村里進區域資料包，2 個未編定圖形保留於全站資產。

目前優先待驗的是 TGOS 圖磚、地圖拖曳後套疊是否對齊，以及社口里第 12 鄰道路兩側的官方判定。

## 鄰別推估比較實驗

`npm run experiment:boundaries` 使用隨附的門牌與里界快照重跑兩組五折空間留出實驗，輸出 JSON 明細及 Markdown 摘要到 `experiments/results/`。`npm run test:boundaries` 可單獨驗證實驗規則及現行 50 公尺色塊的一致性。實驗比較未知位置的鄰別推估，詳細設定、結果與限制見[留出實驗說明](docs/boundary-experiment.md)及[結果表](experiments/results/boundary-experiment.md)。

臺北官方鄰界對照僅作研究，未收錄為網站區域。固定報告的全市比較範圍 D 為 267,811,631.174735 m²，一致率 **34.1973%**、錯鄰率 **5.9236%**、未覆蓋率 **59.8791%**；9,561 個有效單位的 IoU 中位數為 **70.8690%**。三率同以扣除多重覆蓋的 D 為分母，未覆蓋也計入；不是門牌查詢正確率。來源日期不同，差異不能全歸因於推估；臺北是密集都市，不能直接套用到鄉村。完整定義、例外與逐區結果見[臺北報告](experiments/results/taipei-official-comparison.md)及[機器可讀結果](experiments/results/taipei-official-comparison.json)。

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

## 設計稿與實作差異

[DESIGN.md](DESIGN.md) 記錄已落地的 CSS、元件與學區畫法。OpenPencil v2 `全國版設計稿.fig` 位於 repo 外的 Windows `Documents\OpenPencil\taiwan-school-district-map`；本次不修改或複製設計稿、匯出圖與繪圖原始檔，以下是交付採用的差異紀錄：

- 設計稿的收錄狀態與學校卡為斗六先行示意；網站依真實全縣資料顯示雲林已收錄，雲林國中清單完整，東和國中仍揭露未對應地名。西螺示意門牌與固定校數不作正式答案。
- 總覽預設不選斗六，依網址還原；狀態表顯示公告學年度，詳細版本放在卡片。篩選與排序使用原生選單／欄頭；官方快照的遠方島嶼部件保留、另框標示比例，不照示意圖省略。
- 學校代碼固定指派顏色、跨區保持同色；選定學校只替換該校色帶。推估選取無單一門牌時顯示「推估鄰界，非官方界線」。收錄與自由學區不用琥珀。
- 查詢角度統一為「學校／門牌／村里／核對」；手機提供明示的全國總覽連結、搜尋按鈕與條件收合。未採用設計稿未定義操作的漢堡選單與拖曳把手。
- 手機答案卡可捲動保留完整候選與原文，以「回到地圖」與門牌摘要收合／展開；表格換行保留欄名，觸控控制項至少 44px。校名與主要按鈕依單校／多校結果導覽，開合不寫網址，遵循 2026-12-11 裁示。
- 字型已按後續裁示隨站提供，不再只有系統備援：400／700 兩字重共 **216 個 woff2、4,643,676 bytes**；本次首頁下載 **22 個切片、728,744 bytes**，全部同源。此為固定首頁的實測，其他文字與路由可能下載不同切片。
