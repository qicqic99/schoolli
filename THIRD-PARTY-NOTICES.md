# 學區里 SchoolLi 第三方聲明

## 隨網站提供的字型

**Noto Sans TC** 由 `@fontsource/noto-sans-tc` 5.3.2 提供，上游所附著作權聲明為 Google Inc.，採 SIL Open Font License 1.1。網站建置複製所用字重的 Unicode 子集和原套件完整授權至 `dist/site/fonts/`。再散布字型時應連同授權及著作權聲明。[Fontsource 套件](https://www.npmjs.com/package/@fontsource/noto-sans-tc/v/5.3.2)

## 線上地圖及校址查證

- **TGOS MAP API Lite 推廣版**由內政部 TGOS 提供。啟用線上底圖時由瀏覽器載入遠端 API 和圖磚，依服務方的條款及圖資標示使用。離線圖層的來源見[資料來源與顯名](DATA-SOURCES.md)。[TGOS 推廣版說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro)
- 校址位置核對使用國土測繪中心 WMTS 的校園色塊作查證線索，另以學校或主管機關公開資料核對門牌。一般網站建置無需下載該查證用圖磚。[校址圖磚查證說明](docs/school-tiles.md)

## 建置與測試相依

版本取自 [package-lock.json](package-lock.json)。如另行散布任何依賴或其程式檔，使用上游隨指定版本提供的著作權聲明、授權全文和再散布條件。

| 套件及版本 | 授權 |
| --- | --- |
| JSTS 2.12.1 | EDL-1.0 或 EPL-1.0 |
| polyclip-ts 0.16.8 | MIT |
| proj4 2.23.0 | MIT |
| Playwright 與 playwright-core 1.62.1 | Apache-2.0 |
| bignumber.js 9.3.1、fsevents 2.3.2、mgrs 1.0.0、wkt-parser 1.9.0 | MIT |
| fastpriorityqueue 0.7.5 | Apache-2.0 |
| splaytree-ts 1.0.2 | BSD-3-Clause，依套件授權檔 |

政府資料、公告及校址名錄見[資料來源與顯名](DATA-SOURCES.md)及[資料授權](DATA-LICENSE.md)。
