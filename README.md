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

### 下載公開資料

程式庫只有程式與文件。門牌、界線與學區規則放在 [GitHub Releases](https://github.com/qicqic99/schoolli/releases)，依縣市分成 ZIP。[2026-12-15 版](releases/2026-12-15/README.md)收錄 20 縣市 352 區的門牌與里界，以及 16 縣市 288 區的公告學區規則。臺北市、新竹市、屏東縣及臺東縣目前只有門牌與界線，原因見[公告來源清冊](docs/data-sources/district-announcements.md#其餘縣市學區規則的核對事項)。

使用 Node.js 24 與 Python 3.10 以上版本。以下只下載基隆市，再建置可查學區的網站。

```sh
npm ci
npm run data:download -- --county 10017
npm run data:verify
npm run build:public
npm run preview:public
```

下載器會依[本版可信清單](releases/2026-12-15/manifest.json)核對每個檔案，再寫入尚不存在的 `.data-release/public/download`。重複 `--county` 可一次選多個縣市，代碼見[檔案清單](releases/2026-12-15/README.md#檔案清單)。省略 `--county` 會下載全部約 160 MB 的資料。要換一組縣市時，加上 `--out .data-release/<新目錄>`，建置時用 `--input-dir` 指定同一目錄。

建置結果在 `.build/public-site`。全部 288 區實測約 24 分鐘，記憶體峰值約 20.9 GB，輸出約 2.2 GB，請預留至少 24 GB 記憶體。只選幾個縣市則需求較低，單一基隆市約 15 秒。安裝 Playwright Chromium 後，若建置包含基隆市，可執行 `npm run test:public` 驗證門牌查詢及總覽。離線取得、鏡像與維護者打包步驟見[資料發行](docs/data-release.md)。

### 完整網站

`npm run build` 供持有本機完整資料的維護者使用，需要 `data/` 內所有收錄區域的學區規則、校址查證和共用索引輸入。`data/` 不進版本管理，還原方式見[本機完整資料](docs/data-release.md#僅供本機的全國還原驗證)。

```sh
npm ci
npm run build
npm run preview
```

開啟 <http://127.0.0.1:4173/>，由全國總覽查門牌、學校或村里。點選收錄統計旁的「資料來源與授權」，可開啟隨站提供的 `notices.txt`。全國站需透過 HTTP 開啟。全國建置實測約 25 分鐘，記憶體峰值約 22.3 GB，輸出約 2.6 GB，請預留至少 24 GB 記憶體。

若要檢查單一行政區的資料，可只建置該區。以下以斗六市為例，先下載雲林縣，`--rules` 會加入公告學區判讀：

```sh
npm run data:download -- --county 10009 --out .data-release/yunlin
node scripts/build-region.cjs \
  --input .data-release/yunlin/data/regions/10009010/input.json.gz \
  --rules .data-release/yunlin/data/district-rules/yunlin-115/rules.json \
  --output .build/douliu.json
```

參數與資料包欄位見[公告規則建置](docs/district-rules.md)。

持有本機完整資料時，也可執行 `npm run build:legacy` 產生斗六離線版，再開啟 `dist/Douliu-TGOS-Map.html`。地圖資料內建於單檔，TGOS 街道底圖需要網路。舊單檔的 TGOS 線上圖磚尚待實機查驗。

## 參與與授權

歡迎回報資料缺漏、公告差異與網站問題。公開回報請提供縣市、行政區、里鄰、學年度與公告連結，請勿貼出私人住址、住戶姓名、身分證字號或戶籍文件。詳見[貢獻指南](CONTRIBUTING.md)、[隱私說明](PRIVACY.md)及[安全問題回報](SECURITY.md)。

程式授權見 [LICENSE](LICENSE)。資料及文件的授權範圍見[資料與文件授權](DATA-LICENSE.md)。第三方著作權及條款見[第三方聲明](THIRD-PARTY-NOTICES.md)。

## 資料版本

見[來源版本、雜湊與斗六基準](docs/coverage-and-research.md#資料版本)。

## 驗證指令與基準

執行 `npm run test:code` 可在沒有正式資料時驗證座標轉換、區域建置、學區判讀與校區核對，需要正式資料的案例會標示略過。`npm run check:tree` 確認提交只含程式與文件。持有完整資料時，`npm run test:quick` 另驗證斗六單檔建置基準與 352 區快照的公告對應及 SHA-256。全國建置測試另外核對有效門牌總筆數。完整測試指令與歷次結果見[驗證紀錄](docs/coverage-and-research.md#驗證指令與基準)。

## 設計稿與實作差異

見[設計稿與實作差異紀錄](docs/coverage-and-research.md#設計稿與實作差異)。
