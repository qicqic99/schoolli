# 公告規則與區域判讀契約

全縣入口為 `npm run build:region`，寫出 20 個 `dist/regions/<code>.json` 與 `.build/region-reports/<code>.json`；標準輸出為各包大小摘要。單區 CLI 標準輸出仍是完整報告。一般建置離線，只讀經審查的資料與正規化快照，不讀下載檔。

```sh
node scripts/build-region.cjs --input data/regions/10009010/input.json.gz --rules data/district-rules/yunlin-115/rules.json --output /tmp/douliu.json --report /tmp/douliu-report.json
npm run test:rules
```

公開程式入口仍是 `runBuild({inputPath, outputPath, rulesPath?, reportPath?, allowSynthetic?})`，成功回傳實際寫出的區域內容。讀檔、來源核對、幾何與規則檢查都成功後才寫出；規則失敗會拋出含列號的錯誤。未給 `rulesPath` 保留第 01 票的幾何等價入口；正式含學區資料包必須給規則檔，`build:region` 已固定給定。99 代碼仍僅可透過 `allowSynthetic: true` 使用，正式 CLI 不接受。

## 來源與轉寫

`data/district-rules/yunlin-115/rules.json` 是一份公告的規則。原始公告日期為 2025-12-30，採 2026-01-19 修正版，公告檔 SHA-256 為 `2f509fed3ded76ffab91a8012a5c1c5bd04e2b5b2de917809499ff829ca1010a`（19 頁）。`announcement` 保存機關、縣市、學年度、日期、文件名、網頁／下載 URL、下載日期、原檔 SHA、全縣 20 區域與北港附件。教育部 115 學年國小、國中及附設國中部名錄衍生為獨立的 `data/school-directory/moe-115/snapshot.json`（3,579 筆校級紀錄），由 `schoolDirectory {file,sha256}` 參照並驗 SHA。來源 URL、下載日與原檔 SHA 記在相鄰 `sources.json`，衍生內容也保留來源資料。縣市代碼由同版 NLSC 的縣市名稱對照取得。校級、代碼與所在縣市由此官方衍生快照驗證；規則內的 `directory` 只提供已審查的簡稱／校址與鄉鎮市顯示資料，不是學校存在性的依據。

原始 PDF、附件與 CSV 存在 repo 外 `~/.cache/taiwan-school-district-map/raw/` 的 `yunlin-rules115/`、`moe115/`，不進 Git。所有下載檔以 `python3 -I` 讀取，沒有執行下載內容。村里名稱／代碼取自第 01 票鎖定的 NLSC 快照，來源另記 `villageSource`。公告的崙峰里、溝壩里、公館里與「光復」由 `nameMappings` 明示轉成崙峯里、溝埧里、公舘里及光復里，保留公告原字與理由；未知村里不會自動變成自然地名。

`row-ids.json` 固定 194 列（35 列國中、159 列國小含分校），`source-fragments.json` 固定 351 個學區／備註欄片段。列號加 `J:`／`P:` 命名空間，原編號另存 `entries[].sourceRowId`。擷取以 pdftotext 的字詞座標分欄，接合跨頁內容，依句號、分號與項目符號分段；不改寫原文的字詞／標點，移除版面空白。以固定原檔重驗：

```sh
python3 -I scripts/extract-district-source.py --check
```

需要系統 `pdftotext`；缺原檔會列出下載 URL，SHA 不符即停止。去掉 `--check` 可重寫兩份清單，但不得繞過人工審查並同時更新規則檔所記的清單 SHA。

目前轉寫 194 列、838 個陳述，351 個來源片段全部核銷，`complete` 為 true。第02票先行的34列、209陳述及108片段保留為歷史基準。國中第33列蔦松藝術高中只有實驗教育說明，沒有全縣／自由轉入文字，因此仍沒有其他可選陳述；其主要學區已轉寫。

## 規則格式

每個 `entries` 是一校一學級（分校用相同學校代碼加 `branchName`）的一個公告列，含 `rowId`、`schoolCode`、`level`（primary／junior）、學校所在 `regionCode`、`statements`、`notes`、`omitted`。陳述包含：

- `id`：公告內固定、唯一的陳述識別碼；`fragmentIds` 指向固定來源片段。同一片段可以分成多個陳述；不可同時核銷成不同種類。附註必須用複數 `tags` 非空陣列；固定值為 `總量管制`、`實驗教育`、`年級限定`、`新生限定`、`有效期間`、`過渡規定`、`歷史說明`，`noteTags` 同樣驗證。附註保留標籤與原文；不需轉寫的片段必須附理由。
- `scope`：`county`（countyCode）、`region`（regionCode）、`village`、`neighborhoods`、`local` 或 `unmapped`。每個非縣市範圍都寫 regionCode，村里另寫 villageCode／sourceName。`neighborhoods` 接受正整數或含端點的 `[from,to]`；整村除某些鄰唯一編碼為 `kind: "neighborhoods"` 加非空 `exclude`，不與 `neighborhoods` 納入清單並用，優先序等同鄰組；`kind: "village"` 加除外會拒絕。局部範圍必須附無法判定條件與判讀理由。自然地名以 `locality` 表示，絕不參與歸屬。
- `schools`：教育部代碼集合；未知共用學校只在 unknown 分支用空陣列。`role` 為 primary 或 optional；county 只能為 optional。
- `condition`：student（gender: male／female）、parity（field: number／lane、street、parity: odd／even）、range（street、from／to、可加 parity）、addresses（完整 addresses 陣列）、unknown（text）。unknown 可加 `necessaryCondition`，只用可計算條件排除；`pendingLabel`／`summary` 為公告維護者提供的畫面文字。
- `sourceText`、`page`、`label`。鄉鎮市推定理由在 `scopeInference`；描述／局部範圍判斷在 `interpretation {kind,reason}`。同一句自由轉入文字附帶的實驗教育標籤以 `noteTags` 保存，與 `notes` 都屬學校層級，後續公告摘要須一併彙整。
- `crossCounty {sourceText}`、`unpaired {page,reason}`、`overrides [{statementId,reason}]`，分別表示跨縣市、公告未對列、指名取代。未宣告的跨校取代或宣告後沒實際使用都拒絕。

## 判讀、輸出與報告

依總規格七步：鄰組／局部優先於村里、再優先於鄉鎮市；先處理必要條件排除後仍剩的 unknown，再依門牌分支、同層無條件與較大範圍回退；一般學區可被包含它的自由學區吸收；同代碼本校／分校合併；男女結果相同則合併，否則 byStudent；未對應地名不參與判定。同層不同結果、自由學區缺對列、靜態門牌條件重疊（即使沒有門牌命中）、缺少登記里鄰規則或男女覆蓋，都停止並列來源列號。

街路段 NFKC 正規化後完全相同比對。巷／號只取開頭整數，之號依本號；空巷或取不到整數記失敗原因。列舉門牌比對完整文字。可計算條件所指的街路段須在該里鄰門牌出現；unknown 描述的道路不做存在檢查。

資料包新增：

- `districts['村里代碼/鄰'].primary|junior`：single／free／byAddress／byStudent／pending、學校代碼集合、label、分校名、分支條件與結果。`sources` 保留公告 ID、陳述 ID、頁碼、列號及原文。
- `addressDistricts[門牌鍵][level]`：byAddress 命中的分支 ID，對回該里鄰的 branches；來源重複列仍逐筆計入報告，門牌鍵只存一次。
- `unmappedLocalities`：只含本區未對應地名陳述。
- `schoolCodes`：本區陳述引用的代碼；`rules` 保存公告 ID、原 PDF SHA 與本區陳述固定序列化的 SHA。排除整份規則檔 SHA、外區陳述、全縣其他可選與學校附註，所以補寫外區不改本區位元組。generation 仍為其餘資料包內容的 SHA。

byAddress 保留沒有實際門牌命中的可計算分支，並逐門牌保存回退／待核對分支。pending 包含所有剩餘 unknown 分支及可取得的「其餘」結果；公告沒有結果時顯示「公告未載明」。學校集合是分支學校聯集，不指定預設校。

報告 `rules` 含未轉寫列差異、未核銷片段、同校細分／已宣告跨校取代的里鄰及雙方列號、各門牌分支筆數、回退／待核對來源紀錄筆數、無法解析欄位原因、判讀理由、沒有門牌的規則鄰、未對應地名及本區同名地名欄筆數、公告未對列清單。交叉檢查只驗證本區的鏡像、覆蓋、街路與取代；它不能證明轉寫語意正確，判讀理由與原文仍須人工抽查。

舊單檔的 `scripts/render.cjs` 使用同一份規則及判讀器，嵌入 835 鄰的有來源結果；畫面不再編譯寫死的校名／里鄰規則。原 `.build/city-data.json` 的幾何、來源統計與既有匯出契約不變。正式資料包基準會另記在 `test/fixtures/douliu-region-package.json`，舊判讀基準為 `test/fixtures/douliu-district-legacy.json`。

獨立名錄可從外部原始快取再現：`python3 -I scripts/extract-school-directory.py --check`；SHA 不符、缺檔或衍生快照不同即失敗。快照 SHA `f1ec60224d98a9d2f9b4471f8f8ac6ff9d0089ea31cefac6effbbed2e97132ae`。

格式審查後重凍結為 v2／`region-builder-v2`；未給規則的幾何入口為 `districts: null`。正式包 SHA `d689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939`，JSON 16,517,588 bytes、Node gzip level 9 **2,983,581 bytes**。重凍結理由是格式契約升版；835 鄰判讀、本區陳述 SHA、舊 HTML 均未變。

## 全縣轉寫與公告缺漏

第 04 票已補齊 194 列（35 國中、159 國小含分校）、838 陳述，351 個來源片段全部核銷，`complete: true`。未增加或重編 PDF 列號。北港新街里依附件調整後鄰別：北辰國小為2、3及11–38鄰；僑美國小為1、4–10及39–42鄰。

`announcementGaps[]` 是有證據的公告漏列宣告，不冒充來源陳述或新公告列。每筆含唯一 `id`、村里／鄰組 `scope`、`level`、`pages`、`reason`、`expectedRecords`。只有完全沒有主要陳述的登記里鄰才可用它產生 `pending`、空學校集合與「公告未載明」；缺宣告、重疊宣告、宣告未使用或實際筆數不符均停止。資料包與報告只攜帶本區的 `announcementGaps`（另含 `actualRecords` 與 `units`），結果中附該宣告的頁碼證據與原因，不捏造 rowId 或學校。沒有缺漏的斗六包不新增欄位。

古坑樟湖村國小1–8鄰的172筆門牌適用此宣告：PDF第11頁國小表未列樟湖，第2頁國中表不能用來推定國小學區。所有門牌仍保留。分校只有自身陳述時顯示「本校（分校）」；本校與分校同層涵蓋時顯示「本校（含分校）」。
