# 公告規則與區域判讀契約

全縣入口為 `npm run build:region`，寫出 20 個 `dist/regions/<code>.json` 與 `.build/region-reports/<code>.json`；標準輸出為各包大小摘要。單區 CLI 標準輸出仍是完整報告。一般建置離線，只讀經審查的資料與正規化快照，不讀下載檔。

```sh
node scripts/build-region.cjs --input data/regions/10009010/input.json.gz --rules data/district-rules/yunlin-115/rules.json --output /tmp/douliu.json --report /tmp/douliu-report.json
npm run test:rules
```

公開程式入口仍是 `runBuild({inputPath, outputPath, rulesPath?, reportPath?, allowSynthetic?})`，成功回傳實際寫出的區域內容。讀檔、來源核對、幾何與規則檢查都成功後才寫出；規則失敗會拋出含列號的錯誤。未給 `rulesPath` 保留第 01 票的幾何等價入口；正式含學區資料包必須給規則檔，`build:region` 已固定給定。99 代碼仍僅可透過 `allowSynthetic: true` 使用，正式 CLI 不接受。

## 來源與轉寫

### 2026-12-14 收錄的十二個縣市

每個縣市一個規則目錄與一支擷取器。擷取器帶 `--check` 會核對原始檔雜湊、公告文字與已產生的規則；不帶則重寫 `data/district-rules/<目錄>/`。原始檔在 `~/.cache/taiwan-school-district-map/raw/`，各檔的網址、日期與 SHA-256 記在規則檔的 `announcement` 與 `attachments`。逐縣市的來源差異見[公告來源清冊](data-sources/district-announcements.md)。

| 縣市 | 規則目錄 | 擷取器 | 公告來源 |
| --- | --- | --- | --- |
| 新北市 | `new-taipei-city-115` | `extract-new-taipei-rules.py` | 國小、國中一覽表 PDF，另以開放資料 CSV 交叉核對 |
| 桃園市 | `taoyuan-city-115` | `extract-taoyuan-rules.py`（需 PyMuPDF） | 13 區各一份 PDF |
| 臺中市 | `taichung-city-115` | `extract-taichung-rules.py` | 國小、國中公告 PDF，另保存教育局查詢頁原文 |
| 臺南市 | `tainan-city-116` | `extract-tainan-rules.py` | 116 學年度國小、國中一覽表 PDF，中西區公所、府東與安南戶政事務所副本作核對 |
| 高雄市 | `kaohsiung-city-115` | `extract-kaohsiung-rules.py`、`extract-kaohsiung-crosswalk.py` | 國小、國中公告 PDF，另有 7 月里鄰改編對照 |
| 新竹縣 | `hsinchu-county-115` | `extract-hsinchu-county-rules.py` | 115 學年度劃分表 PDF |
| 彰化縣 | `changhua-current` | `extract-changhua-rules.py` | 教育處現行國小（2026-12-17）、國中（2025-01-17）學區表 PDF，未標示學年度 |
| 南投縣 | `nantou-115` | `extract-nantou-rules.py` | 開放資料 38292 的國小、國中 PDF 與附件 |
| 嘉義縣 | `chiayi-county-115` | `extract-chiayi-county-rules.py`（需 PyMuPDF） | 教育處國小、國中 PDF |
| 屏東縣 | `pingtung-115` | `extract-pingtung-rules.py` | 教育處 115 學年度公告的國小、國中附件 |
| 花蓮縣 | `hualien-115` | `extract-hualien-rules.py` | 縣府公報府函附件 |
| 臺東縣 | `taitung-116` | `extract-taitung-rules.py` | 教育處 116 學年度國小、國中 PDF（2026-09-16 更新） |

桃園市與嘉義縣的擷取器用 PyMuPDF 讀表格，系統 Python 沒有這個套件。在隔離環境執行：

```sh
uv venv .build/pdf-env --python /usr/bin/python3
uv pip install --python .build/pdf-env/bin/python pymupdf==1.28.2
.build/pdf-env/bin/python -I scripts/extract-taoyuan-rules.py --check
.build/pdf-env/bin/python -I scripts/extract-chiayi-county-rules.py --check
```

這一輪確立的三個轉寫原則：

- **個人資格條款不進判讀分支。** 兄姊已在學、里辦公處證明、名額限制、額滿順位這類條款，不改變門牌的基本學區，保留公告原文作為學校附註。新北市最初把光復、光興、中信、昌平國小的兄姊隨讀條款轉成整個行政區的待核對分支，使 79 萬筆國小門牌沒有確定答案，後來改為附註。
- **基本學校本身無法判定才待核對。** 路側與地物、兩份官方來源不一致、公告漏列、多校重列同一範圍、依身分證尾數分發，屬於這一類，結果保留所有候選學校。
- **公告沒有標示學年度時不代為標示。** 彰化縣的 `announcement.academicYear` 填 115 供排序與過期判斷，另加 `academicYearUnlabelled: true`，畫面與 CSV 顯示「現行公告（未標示學年度）」。

教育部名錄沒有高級中等學校附設國小部。臺南市沙崙高中國小部、南科實中國小部與臺中市中科實中國小部因此沒有校代碼，相關範圍保留公告原文與待核對，不借用國中部代碼。嘉義縣兩所已停辦的學校另存於規則檔的 `retiredRows`。臺中市與嘉義縣的 `complete` 因此為 false。

### 2026-12-15 收錄的四個縣市與宜蘭縣規則

| 縣市 | 規則目錄 | 擷取器 | 公告來源 |
| --- | --- | --- | --- |
| 基隆市 | `keelung-116` | `extract-keelung-rules.py` | 教育處 116 學年度學區劃分表 PDF（2026-08-19 修正） |
| 苗栗縣 | `miaoli-current` | `extract-miaoli-rules.py` | 教育處學區查詢系統 2026-12-15 的回應快照，未標示學年度 |
| 澎湖縣 | `penghu-current` | `extract-penghu-rules.py` | 教育處全縣學區劃分表 PDF（表內日期 2025-02-06），未標示學年度；馬公市 115 學年度表作核對 |
| 金門縣 | `kinmen-current` | `extract-kinmen-rules.py` | 學區劃分一覽表 PDF（2023-02-06 修正），未標示學年度 |

這四個縣市確立或沿用的作法：

- **線上查詢系統當作公告來源時，快照就是那一批回應。** 苗栗縣查無可下載的公告，擷取器只讀快取裡的查詢回應（全縣八頁與逐鄉鎮市各一份，兩種查法得到相同的 149 列），不連網。公告日期填擷取日，因為頁面沒有標示更新日。
- **同一個里列在多所學校下而公告沒有寫明共同學區，列為待核對。** 基隆市的公告沒有共同學區用語，重列的範圍保留所有候選學校。
- **公告以自然村劃分時，只做完全相同的比對。** 金門縣的公告用村里、自然村與道路段。整村歸一校的用村里範圍；自然村名與門牌地名欄位完全相同時，由擷取器機械列出該自然村的完整門牌作為 `addresses` 條件；道路段用 `range`。不把自然村換算成鄰號，也不採用未經確認的異寫（公告「建東農莊」與門牌「建東農場」分開保留）。
- **自由學區沒有列出學校時不推定。** 澎湖縣六個離島村里的公告只寫自由學區，沒有列適用學校，結果為待核對。

宜蘭縣沒有可公開的門牌點位，只完成規則：`data/pending-district-rules/yilan-115/`、`scripts/extract-yilan-rules.py` 與 `test/yilan-rules.cjs`。規則放在 `pending-district-rules/` 而不是 `district-rules/`，因為建置會掃描後者，而每份公告都必須對得到已收錄的行政區；門牌到手並建出區域資料後再搬過去。規則裡的鄰號尚未用門牌核對，員山鄉 2026 年 3 月分村後的金古村、金泰村也要等門牌到手才能重新對照。

### 嘉義市 115 學年度

公告與核對用 CSV 的網址、日期、SHA-256 記在 `data/district-rules/chiayi-city-115/rules.json` 的 `announcement` 與 `attachments`。原始檔分別放在 `~/.cache/taiwan-school-district-map/raw/chiayi-rules115/announcement.pdf` 及同目錄的 `districts.csv`。以 `python3 -I scripts/extract-chiayi-rules.py --check` 核對檔案、兩份公告的逐校文字與轉寫結果。原始檔查核需要 `pdftotext`。一般建置僅使用已產生的資料。

教育處 PDF 的 28 校對應 CSV 的 29 列，北興國中分男女兩列。人工轉寫保存在 `transcription.txt`，以校名開頭，後續按列記錄適用的男生或女生、里名及鄰號。里名後的 `!` 表示排除，`+` 表示共同學區，`@` 後為道路條件。換版須核對每校的公告原文、片段、校名對照、歷史條款及 `announcement-gaps.json` 的門牌筆數，再以不帶 `--check` 的指令產生資料。北興國中北新里第 1 鄰的 100 至 102 學年度條款只保留為歷史附註。

### 臺北市 115 學年度

`data/district-rules/taipei-city-115/rules.json` 合併四份來源：教育局國中學區一覽表 `j.pdf`（主檔，21 頁）、國小學區一覽表 PDF（17 頁）、data.taipei 的國小與國中里鄰學區對照 CSV。網址、日期與 SHA-256 記在 `announcement` 與 `attachments`，原始檔放在 `~/.cache/taiwan-school-district-map/raw/taipei-rules115/`。公告 ID 的日期採兩份 CSV 的更新日 2026-09-16，國中一覽表更新日 2026-01-23 記在 `originalDate`。

```sh
python3 -I scripts/extract-taipei-rules.py --check
```

查核需要 `pdftotext`。`primary.tsv` 與 `junior.tsv` 是由 PDF 表格擷取的逐格文字，重新擷取要加 `--extract-pdf` 並使用裝有 PyMuPDF 2.2 的 Python。不帶 `--check` 會重寫規則。`npm run test:taipei` 是既有的官方鄰界對照實驗，公告規則的測試是 `npm run test:taipei-city`。

國小 140 校、國中 72 校，共 2,373 個陳述、2,443 個來源片段，每個 PDF 學區儲存格與每個 CSV 序號各自核銷。國小 PDF 有 143 個校名起列，螢橋、忠義、南門各重列一次，合併後為 140 校。

- 公告與 CSV 不一致的範圍不擇一，兩邊各成一個 `unknown` 分支，結果為待核對；來源差異與年級過渡共 36 筆，列在 `differences.json`。
- 年級過渡規定（例如臨江里六年級仍屬三興國小）無法由門牌判定，保留為兩個待核對分支。
- 八所大學區國小轉寫為全市 `optional`。
- 公告提到的新北市學校與里別保留為陳述，新北市不列入本公告的建置區域。
- 柳郷里、恒安里、糖?里以 `nameMappings` 對應柳鄉里、恆安里、糖廍里。芳和、龍門的公告代碼有誤，依 CSV 與教育部名錄對應 333304、333508。
- 信義區富台里第 19 鄰的國小學區以 `announcementGaps` 宣告 124 筆。

### 新竹市 115 學年度

教育處 2025-12-31 公告國小、國中各一份學區劃分表。`data/district-rules/hsinchu-city-115/rules.json` 的 `announcement` 以國小表 `115ps.pdf` 為主檔，國中表 `115jh.pdf`、教育處學區頁與公告消息列在 `attachments`，各有網址、下載日期與 SHA-256；每個陳述另記來源檔名。原始檔放在 `~/.cache/taiwan-school-district-map/raw/hsinchu-rules115/`。採用教育處網站現行版，它比公告附件多一句「總量限制學校依其入學規定辦理」，其餘文字相同。

```sh
python3 -I scripts/extract-hsinchu-rules.py --check
```

查核需要 `pdftotext`。`transcription.txt` 記錄各校在版面文字中的頁碼、起始行與「全部里鄰」欄，「部分里鄰」欄由擷取器解析。31 列國小、15 列國中共 460 個陳述、461 個來源片段，全部核銷。不帶 `--check` 會重寫規則與清單。

- 共同學區依各校原文與鄰組轉寫，對列的另一校必須有鏡像陳述。內湖國中所寫「香中」對應香山高中國中部。
- 標註「★」的八所開放學區國小轉寫為全市 `optional`，原學區優先與額滿限制保留為附註。
- 清大附小「未能入學者分發西門國小」轉寫為 `unknown` 條件，結果為待核對並列出兩校。
- 國中表的客雅里只列第 1 至 7 鄰，其餘有門牌的鄰別以 `announcementGaps` 宣告 205 筆。
- 總量管制、分階段調整、兄姊就學與原屬里鄰等規定保留原文與標籤，不依門牌推定個人資格。
- 調整彙整表下載時只取得封鎖頁，落日規定依現行公告與教育處問答保存，換版時應再嘗試取得原檔。

### 雲林縣 115 學年度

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

街路段 NFKC 正規化後完全相同比對。巷／號只取開頭整數，之號依本號；空巷或取不到整數記失敗原因。列舉門牌比對完整文字。可計算條件所指的街路段須出現在該陳述涵蓋的至少一個里鄰，實際判讀仍逐筆比對。unknown 描述的道路不做存在檢查。

以號碼判定的 range 或 parity 可另指定 `lane`，空字串只接受直號，`"13巷"` 只接受該巷。整巷條件用 `field: "lane"` 比對巷號，不能再加 `lane`。遇到性別與道路方位的交集，unknown 陳述可加 `studentGender`（male 或 female），先套用性別，再保留該分支的道路原文與待核對結果。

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
