# 學區里 SchoolLi

用門牌查國小、國中的公告學區，或由學校反查公告涵蓋的里鄰。

**網站：<https://qicqic99.github.io/schoolli/>**

可查 20 縣市、352 個鄉鎮市區。宜蘭縣與連江縣沒有可公開的門牌資料，尚未收錄。

![斗六市鎮西國小的學區地圖，左側列出涵蓋的 8 村里 116 鄰](docs/images/school.png)

## 可以做什麼

- **查門牌**：輸入地址，查看登記里鄰、國小與國中學區，以及公告原文。依道路或學生條件分校時，一併列出條件。
- **找學校**：由學校反查涵蓋的里鄰，在地圖上看學區範圍。自由學區以斜紋標示。
- **看村里**：逐鄰查看學區，比對官方里界、門牌登記鄰別與推估鄰界。
- **核對資料**：列出落在登記里界外、同座標登記不同里鄰等需要核對的門牌。
- **下載明細**：將所選範圍的里鄰明細存成 CSV。

## 系統畫面

| 全國總覽 | 查門牌 |
| --- | --- |
| ![各縣市收錄狀態表與收錄地圖](docs/images/overview.png) | ![雲林縣政府門牌的國小與國中學區](docs/images/address.png) |
| 各縣市的收錄狀態、公告學年度與已知缺口 | 門牌所屬里鄰、國小與國中學區 |

| 看村里 | 手機版 |
| --- | --- |
| ![斗六市文化里 21 鄰的推估鄰界與門牌登記點](docs/images/village.png) | <img src="docs/images/mobile.png" alt="手機版的鎮西國小學區" width="260"> |
| 文化里的推估鄰界、登記點與核對標記 | 同一筆學校查詢在手機寬度的畫面 |

- 線上網站與畫面由 2026-12-26 公開資料包建置，使用離線圖層，沒有載入線上底圖。資料來源與顯名見[資料來源](DATA-SOURCES.md)。
- 建置含雲林縣的公開網站後，可執行 `npm run docs:screenshots` 重拍。

## 使用前請注意

- **入學資格以公告為準**：查詢結果供參考，請向主管機關與學校確認。
- **推估鄰界不是官方界線**：臺北市採官方鄰界，其餘已收錄地區為推估。
- **學校圖釘不代表校門**：圖釘是名錄地址的門牌點，或國土測繪中心校園範圍內的一點，學校卡會標示採用哪一種。
- **學區外框僅供示意**：學區依門牌登記的里鄰與公告條件判讀。
- **留意學年度**：多數縣市採 115 學年度公告。臺東縣、基隆市與臺南市採 116 學年度公告，適用 2027 年 8 月起入學。苗栗縣、彰化縣、澎湖縣及金門縣的來源未標示學年度。
- **資料日期不一**：各縣市門牌與界線的日期不同，見[全國收錄概況](docs/coverage-and-research.md#全國收錄概況)。

## 資料範圍

| 內容 | 範圍 |
| --- | --- |
| 門牌與村里界 | 20 縣市、352 個鄉鎮市區、10,572,591 筆有效門牌紀錄 |
| 公開的學區規則 | 20 縣市、352 區 |
| 尚未收錄 | 宜蘭縣：門牌位置須付費申請，未經許可不得公開<br>連江縣：沒有公開的門牌位置資料，也查無現行各校學區範圍 |

- 各縣市學區規則的來源與公開依據見[公告來源清冊](docs/data-sources/district-announcements.md#發行範圍複核)。
- 來源清單與顯名見[資料來源](DATA-SOURCES.md)。
- 程式庫只有程式與文件，資料放在 [GitHub Releases](https://github.com/qicqic99/schoolli/releases)。

## 本機預覽

需求：

- Node.js 24
- Python 3.10 以上版本，下載公開資料時使用
- Playwright Chromium，執行瀏覽器測試時使用

### 合成資料示範

適合開發與測試查詢介面，不需要下載資料。

```sh
npm ci
npm run build:demo
npm run preview:demo
```

1. 開啟 <http://127.0.0.1:4173/>，搜尋「合成縣甲太平路」。
2. 進入甲區，選「太平路2號」，查看合成國小與國中學區。
3. 執行 `npm run test:demo` 可驗證這條流程。

### 下載公開資料

以下只下載基隆市，再建置可查學區的網站。

```sh
npm ci
npm run data:download -- --county 10017
npm run data:verify
npm run build:public
npm run preview:public
```

- **選擇縣市**：重複 `--county` 可一次選多個，代碼見[檔案清單](releases/2026-12-26/README.md#檔案清單)。省略時下載全部，約 160 MB。
- **更換縣市**：下載目錄必須尚未存在。加上 `--out .data-release/<新目錄>`，下載後的驗證與建置都用 `--input-dir` 指定同一目錄。
- **檔案核對**：下載器依[本版可信清單](releases/2026-12-26/manifest.json)核對每個檔案的大小與 SHA-256。
- **建置結果**：輸出在 `.build/public-site`。
- **所需資源**：基隆市約 15 秒。全部 352 區約 25 分鐘，記憶體峰值約 22.8 GB，輸出約 2.6 GB，請預留至少 24 GB 可用記憶體。
- **測試**：建置包含基隆市時，可執行 `npm run test:public`。
- **離線取得、鏡像與打包**：見[資料發行](docs/data-release.md)。
- **發布到 GitHub Pages**：見[網站發布](docs/data-release.md#發布到-github-pages)。

### 單一行政區

以下以斗六市為例，`--rules` 會加入公告學區判讀。參數與欄位見[公告規則建置](docs/district-rules.md)。

```sh
npm run data:download -- --county 10009 --out .data-release/yunlin
node scripts/build-region.cjs \
  --input .data-release/yunlin/data/regions/10009010/input.json.gz \
  --rules .data-release/yunlin/data/district-rules/yunlin-115/rules.json \
  --output .build/douliu.json
```

### 完整網站

供持有本機完整資料的維護者使用。`data/` 不進版本管理，還原方式見[本機完整資料](docs/data-release.md#僅供本機的全國還原驗證)。

```sh
npm ci
npm run build
npm run preview
```

- **所需資源**：約 25 分鐘，記憶體峰值約 22.8 GB，輸出約 2.6 GB，請預留至少 24 GB 記憶體。
- **開啟方式**：全國站需透過 HTTP 開啟。
- **來源與授權**：總覽的「資料來源與授權」連到隨站提供的 `notices.txt`。
- **斗六離線版**：執行 `npm run build:legacy`，再開啟 `dist/Douliu-TGOS-Map.html`。
- **TGOS 底圖**：需要網路，線上圖磚尚待實機查驗。

## 驗證指令與基準

| 指令 | 用途 | 需要的資料 |
| --- | --- | --- |
| `npm run test:code` | 座標轉換、區域建置、學區判讀與校區核對 | 無，需要正式資料的案例會略過 |
| `npm run check:tree` | 確認提交只含程式與文件 | 無 |
| `npm run test:demo` | 合成示範的門牌查詢 | 合成示範建置 |
| `npm run test:pages` | 壓縮資料後的 GitHub Pages 版本 | 合成示範建置 |
| `npm run test:public` | 公開網站的門牌查詢與總覽 | 含基隆市的公開建置 |
| `npm run test:quick` | 斗六單檔基準、352 區快照的公告對應與 SHA-256 | 完整資料 |

- 完整測試指令與歷次結果見[驗證紀錄](docs/coverage-and-research.md#驗證指令與基準)。
- 來源版本、雜湊與斗六基準見[資料版本](docs/coverage-and-research.md#資料版本)。

## 參與

- 歡迎回報資料缺漏、公告差異與網站問題，做法見[貢獻指南](CONTRIBUTING.md)。
- 請提供縣市、行政區、里鄰、學年度與公告連結。
- 請勿貼出私人住址、住戶姓名、身分證字號或戶籍文件，見[隱私說明](PRIVACY.md)。
- 安全問題請依[安全問題回報](SECURITY.md)私下通知。

## 授權

- **程式**：[MIT](LICENSE)。
- **自製資料**：CC BY 4.0，顯名「學區里 SchoolLi 貢獻者」，範圍見[資料授權](DATA-LICENSE.md)。
- **政府來源**：依各自的開放條款或網站宣告，見[資料來源](DATA-SOURCES.md)。
- **第三方素材**：見[第三方聲明](THIRD-PARTY-NOTICES.md)。

專案起於 [g0v 社群提案](https://civictech.tw/w/14)，以「學區里 SchoolLi」獨立維護。
