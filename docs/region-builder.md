# 區域正規化輸入與建置契約 v1

公開入口為 `scripts/build-region.cjs` 的 `runBuild({ inputPath, outputPath, allowSynthetic = false })`，以及 CLI：

```sh
npm run build:region
node scripts/build-region.cjs --input data/regions/10009010/input.json.gz --output /tmp/regions/10009010.json
npm run test:regions
```

建置讀取 gzip 與同目錄的 `input-manifest.json`，核對格式版本、檔名、長度及 SHA-256，驗證欄位與幾何後才寫入 UTF-8 JSON，並回傳資料包物件。不讀原始檔，不存取網路。驗證失敗會拋出可定位的錯誤；CLI 回傳非零 exit code。`allowSynthetic` 只供測試 API 使用，正式 CLI 不提供放行 `99` 代碼的旗標。輸出不含目前時間或機器路徑。成功時 CLI 在 stdout 輸出一個固定鍵序 JSON 報告，包含 `formatVersion`、`region`、`generation`、`aliases [{ from, to, expectedCount, actualCount }]` 與全部 `stats`。相同輸入在不同輸出路徑的報告位元組相同；API 仍回傳資料包，失敗不產生成功報告。

`npm run build` 已改為[整站建置](site-shell.md)，包含原斗六單檔；`npm run build:legacy` 僅重建舊單檔，使用 Node.js 內建模組，不需安裝套件。區域資料包另以 `npm run build:region` 建置，需先執行 `npm ci` 安裝鎖版 JSTS。舊單檔與原 GeoJSON／邊界實驗的 `.build/city-data.json` 經相容轉接器使用同一份正規化輸入及幾何計算；原輸出格式保留；依 2026-12-11 使用者決定，舊單檔只替換固定內容排序產生的邊線，其餘欄位與順序維持原位元組。`data/addresses.json` 與 `data/villages.json` 保留為既有匯出來源追溯快照，資料換版時也要同步核對；區域測試逐欄核對兩份門牌快照的全部十一個原欄位與村里幾何，避免校址或匯出引用不同來源。

## 擷取與來源追溯

`npm run build` 與 `npm run build:region` 都從 `data/regions/<行政區代碼>/input.json.gz` 取得建置清單，依各份 `data/district-rules/*/rules.json` 的 `announcement.regions` 配對。每區須恰有一份適用公告。新增縣市時，先核對戶政代碼、官方村里圖形、門牌欄位、座標系統與資料日期，再加入正規化快照及[學區規則](district-rules.md)。

嘉義市使用 UTF-8 CSV，欄位順序與名稱須符合擷取器定義的 11 欄。兩區共用 `chiayi-1151130/嘉義市門牌1151130.csv` 和 `nlsc-1151126/村里界_TWD97經緯度.zip`。各區設定記錄正式來源與 SHA-256。戶政代碼為 7 碼，區域包代碼為 8 碼。重新擷取時可將輸出先寫至暫存目錄比對。

```sh
python3 -I scripts/extract-region.py --config data/regions/10020010/config.json --output-dir .build/check-east
python3 -I scripts/extract-region.py --config data/regions/10020020/config.json --output-dir .build/check-west
cmp .build/check-east/input.json.gz data/regions/10020010/input.json.gz
cmp .build/check-west/input.json.gz data/regions/10020020/input.json.gz
```

臺北市 12 區共用 `taipei-addresses-20261211/addresses.csv`，表頭與嘉義市的 11 欄相同，直接由 `scripts/extract-region.py` 擷取。鄉鎮市區代碼為 8 碼，`addressRegionCode` 與區域代碼相同。每個樓層一筆，全部保留。文山區來源列 688895 鄰別空白，列入 `sourceExclusions`。38 所學校的名錄校址以阿拉伯數字記路段，以 `schoolAddressMappings` 對到中文數字的門牌。官方鄰界另讀縣市快照，見下方契約。

```sh
for c in data/regions/63000*; do python3 -I scripts/extract-region.py --config $c/config.json --output-dir .build/check-taipei/${c##*/} && cmp .build/check-taipei/${c##*/}/input.json.gz $c/input.json.gz; done
```

新竹市三區各有一份 UTF-8 CSV（含 BOM），七欄依序為省市縣市代碼、鄉鎮市區代碼、村里、鄰、地址、橫座標、縱座標。地址合成一欄，由 `scripts/extract-hsinchu-addresses.py` 拆成街路段、地區、巷、弄、號，逐筆核對五欄相接後與原字串相同，遇到未核對過的格式即停止。原始合成地址另存為每筆門牌的 `sourceAddress`，與 `sourceRow` 同屬來源追溯資料，不是門牌身分。三區原始檔放在 `hsinchu-addresses/`。

```sh
python3 -I scripts/extract-hsinchu-addresses.py --output-dir .build/check-hsinchu
for c in 10018010 10018020 10018030; do cmp .build/check-hsinchu/$c/input.json.gz data/regions/$c/input.json.gz; done
```

不給 `--output-dir` 會重寫 `data/regions/` 的三份快照。香山區 1,896 筆里名「香C-」以別名對應至香村里；北區與香山區各有一個未編定村里圖形列入 `omittedVillages`。

2026-12-14 收錄的十二個縣市各有自己的門牌擷取器 `scripts/extract-<縣市>-addresses.py`，都能從原始快取重做快照。有的提供 `--check` 直接與 `data/regions/` 逐位元組比對，有的要用 `--output-dir` 或 `--data-root` 重做到暫存目錄再 `cmp`，參數以各擷取器的 `--help` 為準。各縣市來源的差異：

| 縣市 | 門牌來源 | 處理 |
| --- | --- | --- |
| 新北市 | 民政局 API 完整下載 CSV | 排除空座標 175 筆、鄰號 000 共 2 筆、區碼與里名矛盾 4 筆；541 筆科學記號座標無損展開並保留原字串 |
| 桃園市 | 115 年 10 月 CSV | 原縣市碼 `68` 另存 `sourceCountyCode` |
| 臺中市 | 115 年 11 月 CSV，13 欄 | 採 TM2 121 欄位，排除 9 筆無法判讀的紀錄 |
| 臺南市 | 114 年版 CSV | 官田區舊東西庄里，以及國平里、大學里、德高里、沙崙里的里鄰改編，依戶政與民政局對照表換算並保留原值 |
| 高雄市 | 市府平台 115 年 12 月 CSV | 以 6 月版交叉核對 7 月的里鄰改編 |
| 新竹縣 | 官方 UTF-8 JSON | 不用 BIG5 的 CSV，避開缺字與替代碼 |
| 彰化縣 | 2025-05-01 CSV（CP950） | 14 種缺字村里名共 11,306 筆以別名處理 |
| 南投縣 | CSV，行政區只有名稱 | 以名稱對到行政快照的區域代碼 |
| 嘉義縣 | CSV | 下載主機需調低 TLS 安全等級，仍驗證憑證 |
| 屏東縣 | CSV，標示 UTF-8 實為 CP950 | 瑪家鄉三和村沒有官方村界，885 筆排除判讀 |
| 花蓮縣 | CSV（BIG5） | 1,645 筆地址含缺字「?」，照原文保留 |
| 臺東縣 | CSV（BIG5），號與樓層合欄 | 「號樓」原文放入號欄 |

2026-12-15 再收錄四個縣市，作法相同：

| 縣市 | 門牌來源 | 處理 |
| --- | --- | --- |
| 基隆市 | 民政處戶政科網頁的 115 年 10 月 CSV（BIG5，10 欄）；不在政府資料開放平臺 | 代碼欄填的是市區名稱，原文另存；1 筆鄰別空白排除判讀 |
| 苗栗縣 | 開放資料 178083，截至 2026-06-30（CP950，11 欄） | 5 種里名異寫共 3,285 筆以別名處理 |
| 澎湖縣 | 開放資料 170852，2026-10-05（UTF-8） | TM2 119 分帶，逐筆換算並保留原座標；嵵裡里 352 筆以別名處理 |
| 金門縣 | 開放資料 171571 的 UTF-8 JSON | TM2 119 分帶，逐筆換算並保留原座標；不用 BIG5 的 CSV，保住 643 筆地名字形 |

所有縣市都保留全部原始紀錄，排除的紀錄仍在正規化快照內，只是不參與判讀。全站建置 352 區約需 25 分鐘，區域資料包合計 2,331,282,196 bytes（約 2.3 GB）、逐檔 gzip -9 合計 390,870,789 bytes（約 391 MB）。

`data/regions/10009010/config.json` 記錄區域、戶政代碼、EPSG、別名，以及每個來源的官方網址、來源日期、下載日期、檔名、版本與 SHA-256。原始檔存在 repo 外，每個來源使用獨立目錄：

```text
~/.cache/taiwan-school-district-map/raw/
  yunlin-1150901-01/雲林縣各鄉鎮市門牌座標01-115年9月1日更新.xlsx
  nlsc-1151126/村里界_TWD97經緯度.zip
```

下載位址以 config 的 `sources.*.url` 為準。下載檔視為不可信資料；不執行、不解壓到工作樹，擷取 Python 固定以 isolated mode 執行：

```sh
python3 -I scripts/extract-region.py --config data/regions/10009010/config.json
python3 -I scripts/extract-region.py --config data/regions/10009010/config.json --cache-dir /path/to/raw --output-dir /tmp/normalized-region
```

擷取器先核對所有原始檔 SHA，缺檔列出檔名、下載 URL 與預期快取目錄。ZIP 成員直接讀入記憶體，不執行。門牌十一個原欄位完整保留，含地區／地名、全形門牌與座標原始文字；另存 `sourceRow` 原始工作表列號。村里保留官方 VILLCODE、TOWNCODE、名稱與經緯度幾何。SHP 部件以包含深度分成外環與洞。

輸入 gzip 固定 compression level 9、mtime 0、空 filename；manifest 記錄壓縮設定、長度與 gzip SHA。相同工具重做的位元組相同。一般測試只使用 Git 中的快照，不需快取。

## 正規化輸入

解壓後為 `formatVersion: 1` 的 JSON，包含：

- `config`: `region { code, name, countyCode, countyName }`、`addressRegionCode`、`coordinateReferenceSystem: "EPSG:3826"`、`aliases [{ from, to, reason, expectedCount }]`。
- `sources`: `addresses` 與 `villages` 的檔名、日期、網址、版本及 SHA-256。
- `villages [{ code, name, regionCode, geometry }]`：TWD97 經緯度 Polygon／MultiPolygon，環閉合，支援洞。
- `addresses [{ sourceRow?, countyCode, regionCode, village, neighborhood, street, locality, lane, alley, number, x, y }]`：業務欄位均為原始文字，`x/y` 為有限十進位數文字，鄰為正整數。`sourceRow` 是可選的來源追溯資料，不是門牌身分。

### TM2 119 分帶的來源

建置器、資料包與網站只使用 EPSG:3826（中央經線 121°E），跨區的學校範圍與校址因此永遠在同一個平面上。澎湖、金門、連江的門牌來源是 EPSG:3825（中央經線 119°E），由擷取腳本在產生正規化輸入時換算：

- `scripts/tm2.py` 的 `rezone(x, y)` 把 119 分帶座標換成 EPSG:3826，輸出四捨五入到公釐的十進位文字。投影用 GRS80 與 Krüger 級數，`test/tm2.cjs` 以 PROJ 的結果為參考值，差距在 1 公釐以內，並確認換算後的座標經 `projection.cjs` 反投影回到原本的經緯度。
- 正規化輸入的 `x/y` 是換算後的值；來源座標原文逐筆保留在 `sourceX`／`sourceY`。`config.json` 的 `coordinateReferenceSystem` 仍是 `EPSG:3826`，來源分帶記在 `sources.addresses.coordinateReferenceSystem`。
- 設定檔直接寫 `EPSG:3825` 仍會被 `validate.cjs` 拒絕，因為資料包不支援第二個平面。
- 離中央經線約 1.4 度（澎湖）到 2.7 度（金門）時，EPSG:3826 的長度比實地大約 0.02% 到 0.08%，圖面的正北偏轉 0.6 到 1.1 度。經緯度落點不受影響；推估鄰界是在保角投影上計算，形狀差異可以忽略。金門在這個平面上的橫座標是負值。

建置時依完整的無損門牌鍵作字典序固定排序；`sourceRow` 不參與排序。來源陣列、村里陣列或來源列號重排，都不改三種鍵、資料包位元組或 generation。cell 保留方向並將起點旋轉至數值字典序最小的座標序列；不移動頂點。輸出物件的鍵固定排序。別名只修正登記村里；原始輸入欄位不改寫。輸出 `aliases` 列出各別名實際套用數，必須等於預期數。

## 資料包格式

`formatVersion: 2`、`buildVersion: "region-builder-v2"`。含規則的正式包有 `districts` 物件；未給 `rulesPath` 的幾何入口明確輸出 `districts: null`，使用者介面不能把它當作已收錄學區。正規化輸入與建置報告的格式仍為 v1。`generation` 是刪除 generation 後，其餘物件鍵遞迴排序、以緊密 JSON 加一個 LF 序列化之 SHA-256。陣列維持既定順序。來源清單只含本區來源。

`coordinateReferenceSystem: "EPSG:3826"`、`axes: ["easting", "northing"]`、`units: "m"`。反投影及其數值反解沿用 `projection.cjs`；里界量化至公分。村里資料在 `villages[村里代碼]`，含名稱、平面 Polygon／MultiPolygon、box `[minX,maxY,maxX,minY]`、每鄰來源門牌筆數／位置數／有無色塊，以及標籤位置鍵。

三層鍵表相鄰保存，以減少 gzip 後的重複鍵。所有參照均為鍵，不是陣列索引：

```text
positions[位置鍵].registrations[登記點鍵] = {
  flags,
  nearest: 登記點鍵 | null,
  cell?: [dx1,dy1,dx2,dy2,...],
  edges?: [[對側登記點鍵,x1,y1,x2,y2],...],
  addresses: { [門牌鍵]: 來源紀錄筆數 }
}
```

位置鍵為 `x_y`，使用來源十進位文字經 NFKC、符號／前導零／尾端零正規化，**不經 Number 轉回字串**；幾何座標以 `位置鍵.split('_').map(Number)` 解析。登記點鍵為 `位置鍵~村里代碼~鄰`。門牌鍵為 `登記點鍵~正規化門牌文字`，門牌文字取鍵中登記點前綴後的完整字串，不能任意拆開門牌文字內的 `~`。門牌沿用舊 NFKC 與 G-/H-/I-、路ㄧ段轉換；完全相同文字合併並計數。

旗標為位元遮罩：1 登記里界外、2 同位置異里鄰、4 最近鄰不同、8 最近點異鄰等距。`nearest` 沿用舊行為：旗標 4 時才有最近登記點連結。cell 為相對該登記點的整數公分偏移，**未裁切**；`cellEncoding` 明示此契約。邊線座標為絕對公尺，只在其中一個登記點保存一次。`villages[code].labels[鄰]` 指向位置鍵。

`audit` 包含 outside／conflicting／differentNearest／tiedNearest 的登記點鍵清單與各類不重複位置數。`stats` 保留舊統計名稱，另列 `registrations` 與 `addressKeys`。未啟用官方圖時 `neighborhoodSource` 為 `estimated`。第 01 票的幾何入口不含學區規則、校址或全站索引；第 02 票的正式建置另給 `--rules` 加入規則判讀，契約見[公告規則](district-rules.md)。

## 基準與量測

`test/fixtures/douliu-legacy-build.json` 在修改舊建置前，從 2026-12-11 的公開建置凍結：完整 city-data SHA、每里幾何／登記點與旗標／最近鄰／cell／邊線／標籤／鄰清單／box 雜湊、精簡筆數與文化里範例。不含學區規則。測試會解碼新資料包逐欄核對，cell 忽略環起點；只有邊線依使用者決定重凍結。`test/fixtures/douliu-canonical-edges.json` 固定新邊線雜湊及新 city-data SHA，也固定移除邊線後與原版相同的完整 city-data SHA；邊線差異不得超出已量測的 542 筆改變、1 筆消失、2 筆新增及 1.6387 m 位移。另在沒有舊 JSON 或原始檔的獨立目錄執行舊 CLI，核對新完整 city-data 位元組 SHA。決定、量測方法、最大例與凍結參考見[順序決策報告](region-order-decision.md)。

第 01 票幾何等價基準為 40 里、835 鄰、829 鄰有色塊、56,579 筆來源門牌（56,572 個門牌鍵）、45,797 個位置、45,850 個登記點、44,769 個上色位置、987 個界外位置、52 個同址異鄰位置；7 組完全重複門牌保留筆數。文化里 1,269 筆門牌的鄰、正規化文字與座標逐筆對照 `test/wenhua-baseline.json`，並核對 982 個界內登記點；等價測試解碼實際寫出的檔案。

2026-12-11，Node 24.14.0：資料包 JSON 15,927,039 bytes，gzip level 9 為 **2,972,858 bytes**（小於 3,000,000）。正規化輸入 gzip 為 856,182 bytes。`npm run test:regions` 會重驗大小預算與不同輸出目錄／來源重排的可重現性。合成區域甲的實測里界面積為 1,050,000 平方公尺；洞內與部件之間的兩個控制點標為界外，別名套用 1 筆。

第 02 票加入學區規則後，區域資料包預算為 **1 GB（1,000,000,000 bytes）**。正式入口 `npm run build:region` 的 JSON 為 16,517,588 bytes，gzip level 9 為 2,983,581 bytes；凍結正式資料包 SHA 為 `d689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939`，完整世代與來源參照見 [正式資料包基準](../test/fixtures/douliu-region-package.json)。上段 2,972,858 bytes 是第 01 票未含規則的歷史量測，不再作為正式包上限。`runBuild` 新增可選的 `rulesPath`／`reportPath`；原有幾何等價入口仍保留。

2026-12-11 審查修正重凍結：格式從 v1 升到 v2，以辨識新增的學區結果與純幾何輸出；835 鄰的判讀、幾何與本區陳述 SHA 均未變。完整包 SHA `d689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939`，JSON 16,517,588 bytes、Node gzip level 9 2,983,581 bytes；舊 HTML 的 8,520,739 bytes 與 SHA 不變。

## 全縣來源例外與批次建置

`npm run build:region` 現在建置 `data/regions/` 的全部 20 個雲林區域，各區完整報告寫至 `.build/region-reports/<code>.json`，stdout 提供包大小摘要。單區 CLI 與 `runBuild` 契約不變。`npm run test:county` 驗證來源例外、全縣公告實例、20 包、全站索引與預算；一般 `npm test` 也包含這些測試。

正規化 gzip 保留全部原始門牌與圖形。區域設定可明列以下例外：

- `sourceExclusions[]`：`sourceSha256`、`sourceRow`、`fields`（十一個原欄位）、`reason`、`expectedCount`。建置依完整欄位文字匹配，列號僅追溯；SHA、內容或筆數不符即停止，重複身分宣告拒絕。只在計算前移除明列紀錄，不修改原始快照。資料包及報告的 `sourceExclusions` 分列 `sourceRecords`、`collectedRecords`、`excludedRecords`，`records[]` 保留宣告、`actualCount` 與可搜尋的 `address`。`stats.records` 與里鄰統計計入有效收錄的來源紀錄；沒有排除的區域不新增欄位。
- `omittedVillages[]`：`code`、`note`、`reason`。必須恰好對應一筆空名稱且 NOTE 為「未編定村里」的來源圖形，才可不進區域包。設定及報告明列代碼與原因；全站界線、行政例外資產仍保留圖形。
- `schoolAddressMappings[]`：校址人工地址對照，僅由全站索引使用，不進資料包；契約見全站索引文件。

本版麥寮、元長、四湖、水林共 1,989 筆異寫／缺字以既有別名表處理，預期筆數分別鎖定；界外門牌仍依登記村里歸屬並保留界外旗標。古坑唯一來源排除為荷苞村、荷苞厝58之3號、鄰0；麥寮及臺西兩個未編定村里不加入分析村里集合。斗六正規化輸入及完整資料包維持凍結位元組。

## 官方鄰界快照與核對

v2 選用機制。以 `scripts/region-builder/official.cjs` 的 counties 明列啟用縣市，固定讀 `data/official-neighborhoods/<縣市代碼>/input.json.gz` 與同目錄的 input-manifest.json。一般建置離線驗證版本、SHA、里界來源雜湊、幾何及單位成員，缺檔或不相容即停止。全站索引另核對含官方來源的完整來源表。未啟用縣市不增欄位。

臺北擷取使用[實驗來源清單](../scripts/taipei-comparison/sources.json)的 neighborhoods 與 villages，置於外部快取各自的 cacheDirectory。官方鄰界為臺北市民政局資料集 121424，下載日 2026-12-11，ZIP 成員日期 2026-09-21。里界為 NLSC 2026-11-26。門牌目錄 2026-12-02，另由區域快照供應。版本不同，差異不代表登記錯誤。使用既有 Python 3.10.12、Shapely 2.1.2、GEOS 3.13.1 環境，固定 JSON 鍵序、gzip level 9、mtime 0、空檔名。只讀通過雜湊核對的成員，不解壓到工作樹。

```sh
out=$(mktemp -d)
.build/geojson-venv/bin/python3 -I scripts/extract-taipei-official.py --output-dir "$out"
cmp "$out/input.json.gz" data/official-neighborhoods/63000/input.json.gz
cmp "$out/input-manifest.json" data/official-neighborhoods/63000/input-manifest.json
```

快照含 countyCode、coordinateReferenceSystem、source、villageSha256、crosswalk、exceptions、counts、units、overlaps。沿用對照實驗的 official_units，按 LIE_CODE 分組，核對 SECT_CODE、區名、里名與 NLSC 唯一代碼及碼位，無法唯一對應時列出來源列並停止。456 里共 9,693 筆、9,609 個原始鍵，9,607 個單位。例外類別可能重疊。

| 例外 | 數量 | 處理 |
| --- | ---: | --- |
| 重複 LIE_CODE＋LI_NO | 80 組 | 對同鍵部件取聯集，保留全部來源列 |
| 同鍵多 SDFKEY | 1 組 | 6300400014／027 按原始鍵合併 |
| 多鄰列 | 19 筆 | 按 SDFNAME 範圍或清單展開成員，不拆圖 |
| 不同鍵的鄰清單相交 | 2 組 | 富台里 12、18 鄰及建明里 25、26 鄰各自遞移合併 |
| 里名不一致 | 1 筆 | 陽明區依代碼對應陽明里 |
| 行政區名空白 | 1 筆 | 明義里 26 鄰按同碼紀錄確認文山區 |
| LI_NO 與名稱鄰號不符、對照缺失、對照多義 | 各 0 筆 | 分列例外，對照不明不猜 |
| 不同單位正面積重疊 | 35 處 | 原圖保留，交集聯集另存，總計 6.664015 m² |

- `neighborhoodSource: official` 與 `sources.neighborhoods` 標示來源。各里 `officialUnits[]` 存 villageCode、numbers、sourceRows、geometry（EPSG:3826 公尺 Polygon／MultiPolygon）、label（面內點）。不修補、不裁里界。原 labels 為空物件，不傳 cellEncoding、cell、edges。25 個推估包沿用原契約。士林區舊包單移除 cell、edges，gzip 由 3,060,005 降至 1,443,212 bytes，因此不附帶第二份推估圖。
- neighborhoods 仍限登記鄰。painted 表示有對應官方圖，paintN 計這些登記鄰。positions 仍計來源位置。核對用 JSTS 全縣市空間索引，洞內排除、邊線納入，任一覆蓋單位含登記里鄰即相符。原 1／2／4／8 旗標與最近點保留。16 mismatch 為有落點但登記不同，另存 officialAtPoint 的「里代碼:鄰號清單」。32 uncovered 為無覆蓋，64 missingBoundary 為登記鄰缺圖，可與前兩者並存。audit 各類含 registrations、positions、records，後兩者為去重位置與來源筆數。
- audit.noOfficial 與 noAddresses 為「里代碼/鄰號」陣列，分別為有登記無圖及有圖無門牌。audit.overlaps 存 geometry、area（平方公尺）、members、regionCode。對不同單位正面積交集取聯集，逐面只計一次，跨區歸參與者最小行政區代碼（本版 1 處），不以 NLSC 裁切。stats.official 摘要列出 units、combined、noOfficial、noAddresses、mismatchPositions、mismatchRecords、overlapArea。

### 臺北市 2026-12-14 量測

位置以來源座標去重，筆數含樓層與重複列。面積以平方公尺列至小數六位，合計從未捨入值計算。大小為 bytes，前為同版門牌與公告的推估包，後為官方包，gzip 採 Node level 9。

| 區 | 單位（合併） | 缺圖鄰 | 無門牌鄰 | 不符位置／筆 | 重疊處 | 重疊面積 | JSON 前 → 後 | gzip 前 → 後 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 松山區 | 767（0） | 0 | 4 | 121／1203 | 1 | 0.000285 | 13,363,224 → 11,044,086 | 1,703,191 → 888,175 |
| 信義區 | 910（2） | 0 | 3 | 254／967 | 11 | 0.008662 | 15,925,487 → 13,041,087 | 2,165,905 → 1,142,342 |
| 大安區 | 1025（2） | 0 | 3 | 72／271 | 5 | 0.093695 | 20,452,033 → 17,412,968 | 2,529,782 → 1,364,019 |
| 中山區 | 872（0） | 0 | 2 | 182／865 | 1 | 0.564709 | 20,151,187 → 16,859,446 | 2,544,678 → 1,344,568 |
| 中正區 | 581（1） | 0 | 1 | 174／437 | 0 | 0.000000 | 12,046,551 → 9,942,966 | 1,659,922 → 885,638 |
| 大同區 | 524（3） | 0 | 2 | 98／261 | 0 | 0.000000 | 10,438,422 → 8,381,495 | 1,524,364 → 761,165 |
| 萬華區 | 713（7） | 0 | 1 | 32／104 | 6 | 5.987414 | 14,976,196 → 12,229,698 | 2,174,368 → 1,120,289 |
| 文山區 | 1017（2） | 0 | 0 | 66／295 | 0 | 0.000000 | 17,996,430 → 15,280,887 | 2,432,633 → 1,431,121 |
| 南港區 | 458（2） | 0 | 2 | 50／704 | 0 | 0.000000 | 8,657,881 → 7,393,100 | 1,099,973 → 677,741 |
| 內湖區 | 916（0） | 2 | 2 | 75／232 | 1 | 0.002011 | 18,521,172 → 15,904,745 | 2,344,951 → 1,392,487 |
| 士林區 | 996（0） | 0 | 1 | 852／2435 | 7 | 0.005836 | 20,704,572 → 16,942,938 | 3,060,005 → 1,716,815 |
| 北投區 | 828（0） | 0 | 4 | 160／448 | 3 | 0.001404 | 17,000,159 → 14,299,021 | 2,473,651 → 1,500,048 |
| 合計 | 9607（19） | 2 | 25 | 2136／8222 | 35 | 6.664015 | 190,233,314 → 158,732,437 | 25,713,423 → 14,224,408 |
