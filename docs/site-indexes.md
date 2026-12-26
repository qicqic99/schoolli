# 全站索引建置契約 v1

先建置需要收錄的區域資料包，再建置全站衍生資產：

```sh
npm run build:region
npm run build:indexes
npm run test:indexes
```

`build:indexes` 掃描 `dist/regions/` 的八碼 `.json` 檔，讀取相同代碼的 `data/regions/<code>/input.json.gz`，以及 `data/district-rules/*/rules.json`。啟用官方鄰界的縣市另核對獨立快照、里界版本及資料包的 sources.neighborhoods，詳見[區域建置契約](region-builder.md#官方鄰界快照與核對)。它不重建、不寫入區域資料包；新增區域包後重跑，即更新全站清單與索引。所有一般建置與 `npm test`／`test:indexes` 都離線，只需要 Git 中的正規化快照。原始下載檔只供明確執行的擷取驗證使用。

CLI 可指定 `--regions-dir`、`--inputs-dir`、`--rules-dir`、`--output-dir`。正式 CLI 沒有放行合成代碼的選項。成功時 stdout 為固定鍵序的 JSON 報告，含每項資產的路徑、SHA-256、原始 bytes、gzip level 9 bytes 與效能預算。失敗回傳非零狀態並定位資料；來源與判讀驗證全部成功後才開始寫入。它不提供整組檔案的跨檔案交易，發布者應在完整建置成功後發布整個目錄。

程式公開入口是 `scripts/build-site-indexes.cjs` 的 `runBuild({ regions, rulesPaths, outputDir, ...options })`。`regions` 每項為 `{ packagePath, inputPath }`，`rulesPaths` 是公告規則檔路徑。教育部名錄預設來源與 SHA 固定於 `data/site-indexes.json`。可覆寫 `administrationPath`、`countyNotesPath`、`schoolDirectoryPath` 與其固定 `schoolDirectorySha256`。成功回傳與 CLI 同形的報告；只寫入 `outputDir` 下的衍生資產，不修改來源檔案或區域包。測試 API 才接受 `allowSynthetic: true` 與 `administrationExtraPath`；附加檔只能包含 `99` 開頭代碼，不能覆寫正式代碼。

## 資產

所有 JSON 有 `formatVersion: 1`，以固定鍵序與一個末尾 LF 序列化，不含建置時間或機器路徑。

| 相對網站根目錄路徑 | 內容與載入時機 |
| --- | --- |
| `coverage.json` | `counties`、`regions`；狀態由實際包算出。總覽載入，無須下載區域包。區域包含公告 ID／學年度／日期、門牌日期、里界版本、資料包相對路徑／SHA／格式／generation／大小。縣市附註讀取 `data/administration/county-notes.json`。 |
| `boundaries/counties.json`、`boundaries/regions.json` | 簡化的縣市／鄉鎮市區界線與簡化政策；總覽載入。 |
| `boundaries/villages.json` | 完整村里來源紀錄的簡化圖形，包含無名圖形；不屬總覽首次載入或搜尋必要資產。 |
| `announcements/<id>.json` | `announcement`、`transcription`、`optionalSchools`、`schoolNotes`；隨區域包載入，或於縣市學校分頁首次開啟時載入。可選陳述與附註保留學級、學校代碼、分校、列號、頁碼、原文及標籤。 |
| `schools.json` | 全國教育部校級登錄，包含名錄原文、解析後的縣市／鄉鎮市、簡稱、`branchNames`、`site`、`completeness`；第一次搜尋載入。 |
| `school-districts/<countyCode>.json` | 依學校所在縣市分檔；選定學校才載入。每校每學級包含 `rows`、完整性與 `unmappedLocalities`。 |
| `villages.json` | 有名稱的村里代碼、名稱、所屬行政區與 `collected`；第一次搜尋載入。 |
| `administration-exceptions.json` | 無名圖形的代碼、所屬行政區、原因與數量，供來源稽核。 |
| `addresses.json` | `entries [{ countyCode, regionCode, kind, name, records }]`；`kind` 為 street／locality。第一次搜尋載入，供前綴比對。 |

學校學區列保存 `regionCode`、`villageCode`、`villageName`、`neighborhood`、完整 `result`（不丟分支、條件、分校或來源）、整鄰 `positions`／`painted`，以及 `records { total, belonging, pending }`。三種 records 都是來源紀錄筆數；完整重複門牌照來源筆數計入。依門牌結果只計命中分支；待核對候選另計 pending，不算已屬於該校。依學生條件有確定分支含該校時算 belonging；只有待核對分支含該校時算 pending。

完整性以「學校代碼＋學級」判定，與校址解析分開。狀態為 uncollected／unconfirmed／incomplete／complete；`label` 為規格中文，`reasons` 依決策表順序列出所有原因。只有其他可選陳述的學校使用特殊 optional／「全縣可自由轉入」。搜尋直接讀此摘要，不需下載學校學區分檔。分校維持本校代碼，以 `branchNames` 及判讀內的分校名稱表示。

校址保留名錄完整地址。從縣市與鄉鎮市前綴解析所在區域，再對已收錄包的完整門牌鍵；同位置多鍵可採用，多位置時才用名錄村里縮小。零匹配或仍多位置時標「校址未對應」，區域未收錄時標「校址尚未收錄」，兩者均 `site: null`；詳細契約見下節。斗六原 19 所學區相關學校中 16 所有校址；全國名錄另有正心及維多利亞等私校校級，斗六共 19 筆校級登錄有座標，兩個數字的分母不同。

地址索引讀取同版正規化輸入的 street／locality，不從合成門牌文字猜欄位。只有沒有街路段的列才用地名。建置先核對 gzip manifest，再逐鍵核對輸入與包的門牌鍵／來源筆數；另核對來源版本、區域身份、包 generation，以及重算公告判讀是否等於既有包。修改本區規則後須先重建該區；補寫外區規則不影響既有區域包。

## 行政區來源與例外

官方原始檔都在 repo 外 `~/.cache/taiwan-school-district-map/raw/`。URL、下載日期與 SHA-256 在 `data/administration/sources.json`；`input.json.gz` 及 `input-manifest.json` 是可離線重建資產的正規化快照。

- 縣市：`COUNTY_MOI_1090820`，來源日期 2020-08-20。
- 鄉鎮市區：`TOWN_MOI_1120317`，來源日期 2023-03-17。
- 村里：`VILLAGE_NLSC_1151126`，來源日期 2026-11-26。
- 三者下載日期均為 2026-12-11；來源日期按 ZIP 中的實際版本，不以下載日取代。
- 快照包含 22 縣市、368 鄉鎮市區、7,986 筆村里圖形紀錄。206 筆英數代碼紀錄的來源村里名稱空白（S 171、I 12、P 19、R 4），具名紀錄為 7,780 筆。

2026-12-11 協調者確認：無名圖形仍保留在來源快照及獨立界線資產，列入例外清單，原因固定為「來源無村里名稱」。搜尋索引只含 7,780 筆具名紀錄，不自造名稱；測試核銷具名與例外合計 7,986。縣市／鄉鎮圖形不因村里無名而移除任何部件。

總覽圖形採 Douglas–Peucker，經緯度容差 0.002 度；小環逐次減半容差直到保留至少三個頂點，不刪除小島部件，座標保留小數七位。此簡化只供瀏覽，不取代區域包內的分析里界。擷取器直接讀 ZIP 成員，先驗 SHA，不解壓或執行下載內容；固定 gzip level 9、mtime 0、空 filename。

```sh
python3 -I scripts/extract-administration.py
python3 -I scripts/extract-road-counts.py --check
npm run test:administration:raw
```

缺少快取時擷取器列出下載 URL 與預期位置。原始來源測試單獨執行；一般測試不讀這些下載檔。

## 預算與目前範圍

每個資料包 gzip level 9 預算為 1,000,000,000 bytes。總覽資產報告只量測收錄清單與縣市／鄉鎮界線，不包含網站 HTML／JS／CSS，`fullPageVerified` 固定 false。完整首頁 500,000 bytes 預算、請求數與載入時機由 `npm run test:site`／`npm run test:yunlin` 從瀏覽器請求紀錄驗證；2026-12-14 納入臺北官方鄰界後，建置器列計所有首頁資產 gzip 為 360,323 bytes。

地址索引的全國推估固定取戶政司 113 年路名資料：全國 35,224 筆、雲林 1,981 筆，原檔 SHA `508a4b45608cc6adb85d0d104aa06b0326fefdd1ce80595558eec9f0b33397a2`；來源與衍生筆數在 `data/road-counts/`。擷取命令可重現筆數。雲林未收錄滿全部行政區時，報告為 `requires-full-yunlin`、估算值為 null；第 04 票收錄滿全縣後自動用實際雲林地址索引 gzip bytes × 35,224 ÷ 1,981 檢查 1 MB 上限。

目前斗六有 384 個街路段、9 個地名，地名門牌 1,173 筆；全部來源門牌 56,579 筆。雲林全縣完成收錄與轉寫後，雲林國中為「完整」；東和國中為「不完整：有對不到村里的範圍」。斗六資料包的 SHA 與第 02 票正式基準不變。

TGOS 線上圖磚與真實套疊仍待既定實機查驗，本票的離線建置及契約測試不代表該項通過。

## 區域畫面的學校顯示資料

公告摘要另外附 `schools`，取自同次建置的學校登錄，僅包含該公告各學級引用的學校。區域畫面據此呈現學校清單與校址圖層；縣市學校分頁也使用同一摘要，首次開啟分頁才下載、載入後才顯示學校數。區域清單只列摘要引用且本區有學區里鄰或校址的學校，不擴充到僅在名錄中出現的私校。仍不在進入區域時下載全國搜尋索引；完整 `schools.json`、`villages.json`、`addresses.json` 保持首次搜尋焦點／搜尋才載入，學校深連結從公告摘要 schools 按代碼取得資料，不預載全國登錄。選定學校後才讀其所在縣市的學區索引，跨區選校依明細中的區碼載入選定範圍的資料包，詳見[跨區學區顯示範圍](site-shell.md#跨區學區顯示範圍)。此欄為衍生顯示資料，不改區域包或公告判讀。

## 全縣校址與排除門牌契約

校址仍保留教育部原文，另以 `siteStatus` 表達 `resolved`（校址已對應）、`uncollected`（校址所在區域尚未收錄）、`unmatched`（校址未對應）。`site` 只在確定唯一位置時存在；同位置的多個門牌鍵可採用，`site.addressKeys` 與 `registrations` 完整保留各登記。多位置時只用名錄明寫的村里縮小；不得用學區或距離猜座標。無匹配或仍多位置時 `site: null`，`siteStatus.reason` 與 `candidates` 記錄原因／候選門牌，不影響學區完整性。台／臺兩側一致正規化，含「街」字的村里名稱也可解析。

區域 `config.schoolAddressMappings[]` 逐校級明列 `schoolCode`、`level`、`directoryAddress`、`address`（對應的完整門牌）、`reason`、`expectedCount`（匹配門牌鍵數），可另附追溯 `sourceRows`。來源名錄原文、區域、預期鍵數不符，重複或未使用對照，都停止；不做通用刪除「路／村」的模糊配對。51筆經核對異寫保留在各區設定中。建置報告 `schoolSites` 列出已解析／區域未收錄筆數、實際採用的地址對照，以及每所未對應學校的地址與原因／候選。

地址索引的 `entries[].records` 只計有效收錄來源筆數。街路與地名都空白的門牌，有具名巷的以巷名列為 locality；完全沒有名稱的不進名稱索引，改在 `addresses.json.unnamed [{ regionCode, countyCode, records }]` 計數，仍可從所屬村里與鄰查到。`coverage.json` 的公告若帶 `academicYearUnlabelled: true`，表示來源沒有標示學年度。存在排除紀錄的路段另有 `excludedRecords`，即使收錄筆數為0也保留搜尋路由。`addresses.json.excludedAddresses[]` 含區域／縣市代碼、完整原欄位、來源SHA／列號、正規化門牌、原因及筆數，供第09票顯示「來源鄰別為0，未收錄」。全國換算預算包含這些揭露資料，不把被排除地址算成可查學區的有效門牌。

全縣20區已收錄；雲林國中完整，東和國中僅因未對應地名而不完整。資料包gzip上限1GB，地址索引gzip 16,867 bytes、按35,224／1,981換算約299,911 bytes；全縣來源／收錄／排除門牌分別288,548／288,547／1。前文斗六地址筆數仍是本版斗六子集統計。

## 總覽說明卡統計（08）

已收錄 `coverage.regions[]` 增加 `statistics`：`villages`（村里數）、`neighborhoods`（登記里鄰數）、`records`（有效收錄來源門牌筆數，保留完全重複來源列的筆數，不含來源排除）、`primarySchools` 與 `juniorSchools`（各學級主要學區判讀引用的學校代碼去重數，含分支候選與跨區學校）。全部由同次已驗證資料包衍生，不寫入或改動資料包。總覽說明卡連同既有公告學年度／日期、門牌日期與里界版本讀取此清單，不另下載區域包或學校索引。

### 校區、來源與離線檢核

`npm run build:indexes` 會對實際載入的區域包驗證校址，產生 `dist/school-site-audit.json`。各校的 `campuses` 同時刊在 schools.json 與引用該校的公告摘要。主校鍵為「學校代碼／學級／main」，分校使用同一校級與固定校區 id，名稱另存 name。跨文件連結沿用既有校級。舊資料或未收錄區域若無 campuses，從 school.site、siteStatus 與 address 讀取本校；branchNames 僅供列名，沒有獨立點。school.site 與 siteStatus 永遠代表本校。校址與學區公告完整性分別判定。

| 校區欄位 | 讀法 |
| --- | --- |
| site、siteStatus | 原有門牌點結構與 resolved／unmatched／uncollected；以校園範圍定位時 site 只有 x、y，沒有門牌鍵與登記里鄰。無點用 null，分校不得沿用本校點。 |
| pointType、address | pointType 為 address 表示門牌點，extent 表示校園範圍內的一點，無點用 null。地址保留名錄或查證原文，分校資料未載時為 null。 |
| extent | 配對到的官方校園範圍：name 校名、surveyed 圖資年月（YYYYMM）、doorplateMeters 門牌點到範圍的公尺數（在範圍內為 0，沒有門牌點時省略）、note 人工對照說明。沒有配對時省略整欄。 |
| reviewStatus | verified 校址已核對、address 門牌定位、extent 校園範圍定位、pending 位置待確認、unmatched 校址未對應、uncollected 區域尚未收錄。舊版 resolved 預設 address，unmatched 有相衝候選時為 pending。 |
| reason、sources、evidence | 理由字串、名錄 directory／門牌 addresses／官方村里界 villages／校園範圍圖 extents 的日期、網址及 SHA、逐項覆核證據陣列（url、date、quote）。缺省證據為空陣列。 |
| containingVillages | 點位落入已載入完整官方村里幾何的所有 code、name、regionCode、regionName。空陣列表示在本次涵蓋範圍未找到或沒有點位。登記村里另讀 site.villageCode、registrations。 |

報告 rows 逐校區列出校級、校區與來源，counts 分列公告校級、僅名錄校級及分校。boundaryScope 列出實際檢查的區域。使用正規化輸入內的完整 Polygon／MultiPolygon 及洞；全國概覽的簡化界線不用於判定。changes 比對 01 前的 229 筆穩定校級，分列新增、移動、失去及取得定位，pending 列出當次待確認或未對應項目。只建部分區域時依該次收錄範圍比對。線上核對另見[官方 SCHOOL 圖層抽查](school-tiles.md)。

覆核資料存於 `data/school-directory/campus-reviews.json`。先執行 `node scripts/campus-review-template.cjs 094736 primary hukou` 取得該版範本，其他校區 id 可從報告 rows 查閱。填入校方地址原文、理由、證據網址、原文與查核日期。expected 鎖定名錄原地址及三項來源 SHA，matchedAddressKeys 保留原始門牌匹配結果；addressKeys 填入已覆核門牌的完整鍵集合（主校與分校各自獨立）。確認點位用 verified，有爭議而保留原點或暫隱用 pending，無可對應門牌用 unmatched。新增定位須以 verified 並指向同一位置的實際門牌鍵。建置遇來源、預期匹配、鍵、校級或校區不符即失敗，重新查證後才更新對照。名錄上的序號、顯示順序或地圖像素不可作識別碼。

合成範例 `require('./test/fixtures/campus-review.cjs').campusFixture()` 提供建置輸入及兩筆覆核紀錄；`reviewedSchoolFixture()` 回傳同校三校區的登錄輸出，可直接供學校卡、圖釘與鍵盤互動測試使用。東分校有獨立門牌，西分校保留未定位。

報告 addressRows 提供命中或相衝候選的原始門牌欄位、來源列號與完整鍵。registrationDistances 逐一登記村里列出界外距離（公尺）；在界內記 0，未定位用空陣列。以 EPSG:3826 計算到完整官方界線線段的最短距離並四捨五入至公分，實際定位精度仍依來源。

若名錄／校方地址的字形與已核准登記原文不同，另填 matchedAddress（實際門牌街路地名及號碼），理由與證據須解釋其對應。匯入器比對 regionCode、有效日曆日期、門牌文字與同位置的全部同文登記鍵；座標相同而登記鍵變動時，差異類別為 registration-change。

### 以官方校園範圍核對與定位

`scripts/extract-school-extents.py` 讀取國土測繪中心「各級學校範圍圖」兩個分帶的原始 ZIP，核對 SHA-256、欄位與投影後，輸出 `data/school-directory/nlsc-1151110/snapshot.json.gz`。119 分帶的範圍換算為 EPSG:3826。原始檔放在 `~/.cache/taiwan-school-district-map/raw/nlsc-school-extent-1151110/`。

```sh
python3 -I scripts/extract-school-extents.py --check
node --test test/school-extents.cjs
```

`scripts/site-indexes/extents.cjs` 依下列順序處理每個校區：

1. 從校名取出核心名稱、學級、設立別與分校名稱，在同一縣市內比對。範圍圖校名帶有鄉鎮市區時，必須與名錄地址的行政區相同。
2. 附設國中部優先採同名高中的範圍。同名高中與高職分開比對。分校只採自己的範圍，本校不採分校的範圍。
3. 校名規則無法對應的學校，逐校列在 `scripts/site-indexes/extent-reviews.json`，附名錄校名、範圍圖校名與理由。`extent: null` 表示範圍圖不是名錄所載的校區。名錄校名改變、範圍圖沒有該校名或資料重複時，建置停止。
4. 門牌點在範圍內或距範圍 50 公尺以內時，保留門牌點。門牌登記里與點位所在里不同，但點位在自己的校園時，不再列為待確認。
5. 沒有門牌點，或門牌點距範圍超過 50 公尺時，改用範圍內離邊界最遠的一點。同校有多塊範圍時採面積最大的一塊。

校園範圍只決定圖釘位置，不影響公告學區與門牌判讀。`schoolExtents` 由呼叫端指定快照路徑與 SHA-256，省略時只用門牌定位。
