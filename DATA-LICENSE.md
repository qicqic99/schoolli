# 學區里 SchoolLi 資料授權

[MIT 授權](LICENSE)適用於 SchoolLi 貢獻者有權授權的自有程式，包括供開發者使用的自有程式說明。資料、公告或網站摘錄、外部字型和圖資各依所列來源與條款使用。第三方程式、字型及服務見[第三方聲明](THIRD-PARTY-NOTICES.md)。名稱、標誌及品牌素材如有另行授權，以該素材的標示為準。

## 專案自製內容

學區里 SchoolLi 貢獻者以 [CC BY 4.0 國際授權](https://creativecommons.org/licenses/by/4.0/deed.zh-hant)釋出下列內容中有權授權的自製部分，顯名為「學區里 SchoolLi 貢獻者」。

| 檔案或欄位 | 自製內容 |
| --- | --- |
| 公開包內 `data/regions/<區碼>/config.json` 及 `input.json.gz` 的 `config` | 來源正規化的原創編排及 `aliases`、`omittedVillages`、`sourceExclusions` 的處理理由與 `geometryNotes` 的自製說明。各欄內原始值及引用仍依各來源。 |
| 公開包內已列入發行政策的 `data/district-rules/<來源>/rules.json`、`row-ids.json`、`source-fragments.json` 及南投的 `source-rows.json` | 原創規則編排、結構化判讀、識別碼與自製文字。涵蓋 `entries` 中的自製適用範圍、條件、判讀附註與引用索引，以及片段清冊的自製編排。公告原文與 `sourceText` 等引用欄位仍按引用來源及文書性質處理。 |
| `dist/douliu-estimated-neighborhoods.geojson`、同系列單里鄰 GeoJSON、`douliu-estimated-neighborhood-artifacts/<generation-id>/` | 斗六匯出的自製推估幾何、泰森模型加工成果、衍生差異報告及自製編排。原始門牌、既有官方界線、來源圖資或附件內獨立第三方素材沿用其來源條款。 |

可依 CC BY 4.0 分享及改作上述自製內容。再利用時請保留顯名、授權連結及可取得的原作連結，並標明本次及既有變更。資料包內政府開放資料與其衍生物仍應保留機關顯名、版本與來源條款。部分依法得自由使用的公文引文取決於文書本身。尚待確認的公告與校址引文、第三方著作、品牌名稱、標誌、外部素材及軟體各依權利來源處理。上表的授權聲明與[發行政策](scripts/data-release/policy.json)逐檔核定的散布範圍各自適用。推估成果的自製部分授權已生效，整份產物的散布仍須核對上游權利及發行清單。

## 顯名範例

> 學區里 SchoolLi 貢獻者，《斗六推估鄰界》，SchoolLi 2026-12-26 資料快照，自製推估與編排採 CC BY 4.0（https://creativecommons.org/licenses/by/4.0/deed.zh-hant）。原作與來源清冊：https://github.com/qicqic99/schoolli/blob/main/DATA-SOURCES.md 。下游變更：裁切至文化里並轉為 GeoPackage。
>
> 上游資料：雲林縣政府民政處，2026，《雲林縣門牌座標資料》，115/09/01 XLSX 分檔 01，https://opendata.yunlin.gov.tw/OpenDataContent.aspx?n=8350&s=1788 。內政部國土測繪中心，2026，《村里界圖（TWD97 經緯度）》，VILLAGE_NLSC_1151126，https://data.gov.tw/dataset/7438 。原資料依政府資料開放授權條款第 1 版釋出，https://data.gov.tw/license 。SchoolLi 將門牌與官方里界正規化，再以 50 公尺泰森模型推估鄰界。

## 政府開放資料

依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)釋出的來源及其衍生物，依條款附件標示原資料提供機關、年份、資料名稱及版本、依本條款公開釋出的聲明與條款連結。條款第 4 條第 2 項記載與 CC BY 4.0 相容。使用時仍應保留來源及顯名資訊，並核對該份檔案確實由機關依條款釋出。全國網站的總覽已提供隨站建置的 `notices.txt`。斗六單檔與獨立下載檔的隨附顯名仍待核對。

公開公告、網站資料開放宣告、原始 PDF 或 ODT 及附件內第三方內容可能各有不同的再利用依據。公文是否符合《著作權法》第 9 條所列範圍須依個別文書判斷。來源清冊中待核對的項目應先確認文件屬性、權利與實際散布內容，再確定其公開範圍。[經濟部智慧財產局說明](https://www.tipo.gov.tw/tw/copyright/692-16049.html)

## 公開資料包

2026-12-26 版的[發行政策](scripts/data-release/policy.json)逐檔列出允許散布的路徑及 SHA-256。公開資料包含行政區快照、教育部名錄快照、國土測繪中心校園範圍快照、臺北市官方鄰界，以及 20 縣市 352 區的門牌與村里界輸入快照、學區規則與驗證清冊。全國包彙集此範圍內的縣市檔，覆蓋範圍與網站建置不同。每個資料包應隨附來源清冊和授權說明。快照改版或檔案內容變更時，須重新核對來源、內容與顯名，再更新政策。

公開區域輸入與設定移除人工校址配對欄位。規則檔保留判讀所需的轉寫及出處。原始公告附件、校址查證引文、含學區判讀的區域輸出、全站索引及圖磚均留待個別審查。本機驗證包可能含上述資料，應留作本機查核。

政府開放資料沿用上游授權及顯名。資料包的範圍由發行政策指定，個別網站的條款與本專案自製內容的授權仍以各自的聲明為準。

花蓮、金門、新竹縣的規則，以及南投規則中的 7 個片段，依《著作權法》第 9 條公文納入。臺北市的部分內容及新竹市、屏東縣、臺東縣的規則，來源網站沒有涵蓋該表的開放授權，本專案也未取得機關的個別同意，依[公告來源清冊所列判斷](docs/data-sources/district-announcements.md#2026-12-25-增列的-4-縣市)註明出處後納入。其餘縣市依發布機關的開放宣告或政府資料開放授權條款納入。逐件依據見[學區公告來源清冊](docs/data-sources/district-announcements.md#發行範圍複核)。這是本專案依現有證據所做的判斷，不構成法律意見。

## 權利人聯絡

機關或權利人認為公開內容的授權、出處或引用範圍有誤時，請在 [GitHub Issues](https://github.com/qicqic99/schoolli/issues) 指明檔案與依據。維護者核對後會更正顯名，或在新版資料包移除該項內容，並於發行說明記錄變更。
