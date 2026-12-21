# 學區里 SchoolLi

用門牌查國小、國中的公告學區，或由學校反查公告涵蓋的里鄰。可查看自由學區、分發條件與來源原文，也能在地圖上比對官方里界、門牌登記鄰別與推估鄰界。

專案起於 [g0v 社群提案](https://civictech.tw/w/14)，以「學區里 SchoolLi」獨立維護。進入鄉鎮頁後，可切換「找學校」、「查門牌」、「看村里」和「核對」，並下載所選範圍的里鄰明細 CSV。

## 資料範圍

2026-12-15 的建置涵蓋 20 個縣市、352 個鄉鎮市區、10,572,591 筆有效門牌紀錄。宜蘭縣與連江縣尚未收錄。

多數縣市採 115 學年度公告。苗栗縣、彰化縣、澎湖縣及金門縣的全縣來源未標示學年度，各縣市門牌與界線的資料日期也有差異。查詢時請核對所在地與學年度，入學資格及招生結果以主管機關與學校公告為準。臺北市採官方鄰界，其餘已收錄地區使用推估鄰界。學區判讀依門牌登記里鄰與公告條件，學區外框僅供示意。

各縣市公告日期、缺漏、統計與案例見[資料版本與研究紀錄](docs/coverage-and-research.md#全國收錄概況)。來源清單與顯名見[資料來源](DATA-SOURCES.md)。

## 本機預覽

### 合成資料示範

使用 Node.js 24，從專案根目錄執行下列指令。示範版使用合成行政區、門牌和公告，適合開發與測試查詢介面。

```sh
npm ci
npm run build:demo
npm run preview:demo
```

開啟 <http://127.0.0.1:4173/>，搜尋「合成縣甲太平路」，進入甲區後可選「太平路2號」查看合成國小與國中學區。輸出位於 `.build/demo`，只需要程式、測試用合成樣本和 npm 相依套件，地圖使用本機圖層。安裝 Chromium 後可執行 `npm run test:demo` 驗證這條流程。

### 公開資料包與全國正式版

[2026-12-15 公開候選包](releases/2026-12-15/README.md)收錄 352 區基礎快照，以及基隆市、苗栗縣、雲林縣、桃園市、花蓮縣、金門縣及澎湖縣共 83 區的公告學區規則。基礎快照可用於重建單區門牌與界線幾何，有對應公告規則的區域也可重建學區判讀。下載、驗證與單區建置步驟見[資料發行](docs/data-release.md)。公開下載端點尚未發布。

使用 Node.js 24 與 Python 3.10 以上版本。將同版的 `manifest.json`、`shared.zip` 與 20 個縣市 ZIP 放在 `.data-release/public/pack/`，再執行以下指令。下載器會依[本版可信清單](releases/2026-12-15/manifest.json)比對內容，僅寫入尚不存在的還原目錄。

```sh
npm ci
npm run data:download
npm run data:verify
npm run build:public
npm run preview:public
```

已還原資料時，可略過 `data:download`。預設從 `.data-release/public/download` 建置到 `.build/public-site`。安裝 Playwright Chromium 後，若建置包含基隆市，可執行 `npm run test:public` 驗證門牌查詢及總覽。

只選部分縣市時，請備妥共用包及選定的縣市 ZIP，至少要有一個縣市附學區規則。若要增加縣市，請一次指定所有需要的代碼，改用新的目錄，避免覆寫已驗證的資料。例如同時還原臺北市的基礎資料和基隆市的公告學區：

```sh
npm run data:download -- --county 63000 --county 10017 --out .data-release/north
npm run build:public -- --input-dir .data-release/north
```

### 完整網站

`npm run build` 需要本機完整資料，包括所有收錄區域的學區規則、校址查證和共用索引輸入。備妥[本機完整資料](docs/data-release.md#僅供本機的全國還原驗證)及 Node.js 24 後，從專案根目錄執行：

```sh
npm ci
npm run build
npm run preview
```

開啟 <http://127.0.0.1:4173/>，由全國總覽查門牌、學校或村里。點選收錄統計旁的「資料來源與授權」，可開啟隨站提供的 `notices.txt`。全國站需透過 HTTP 開啟。全國建置實測約 25 分鐘，記憶體峰值約 22.3 GB，輸出約 2.6 GB，請預留至少 24 GB 記憶體。

若要檢查單一行政區的資料，可在 `npm ci` 後只建置該區。以下以斗六市為例，`--rules` 會加入公告學區判讀：

```sh
node scripts/build-region.cjs \
  --input data/regions/10009010/input.json.gz \
  --rules data/district-rules/yunlin-115/rules.json \
  --output .build/douliu.json
```

參數與資料包欄位見[公告規則建置](docs/district-rules.md)。

若只想查看斗六離線版，執行 `npm run build:legacy` 後開啟 `dist/Douliu-TGOS-Map.html`。地圖資料內建於單檔，TGOS 街道底圖需要網路。舊單檔的 TGOS 線上圖磚尚待實機查驗。

## 參與與授權

歡迎回報資料缺漏、公告差異與網站問題。公開回報請提供縣市、行政區、里鄰、學年度與公告連結，請勿貼出私人住址、住戶姓名、身分證字號或戶籍文件。詳見[貢獻指南](CONTRIBUTING.md)、[隱私說明](PRIVACY.md)及[安全問題回報](SECURITY.md)。

程式授權見 [LICENSE](LICENSE)。資料及文件的授權範圍見[資料與文件授權](DATA-LICENSE.md)。第三方著作權及條款見[第三方聲明](THIRD-PARTY-NOTICES.md)。

## 資料版本

見[來源版本、雜湊與斗六基準](docs/coverage-and-research.md#資料版本)。

## 驗證指令與基準

執行 `npm run test:quick` 可驗證座標轉換、學校名錄、斗六單檔建置基準、隨站來源聲明與 352 區快照的公告對應及 SHA-256。全國建置測試另外核對有效門牌總筆數。完整測試指令與歷次結果見[驗證紀錄](docs/coverage-and-research.md#驗證指令與基準)。

## 設計稿與實作差異

見[設計稿與實作差異紀錄](docs/coverage-and-research.md#設計稿與實作差異)。
