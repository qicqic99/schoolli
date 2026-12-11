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

`audit` 包含 outside／conflicting／differentNearest／tiedNearest 的登記點鍵清單與各類不重複位置數。`stats` 保留舊統計名稱，另列 `registrations` 與 `addressKeys`。`neighborhoodSource` 固定為 `estimated`。第 01 票的幾何入口不含學區規則、校址或全站索引；第 02 票的正式建置另給 `--rules` 加入規則判讀，契約見[公告規則](district-rules.md)。

## 基準與量測

`test/fixtures/douliu-legacy-build.json` 在修改舊建置前，從 a895660 的公開建置凍結：完整 city-data SHA、每里幾何／登記點與旗標／最近鄰／cell／邊線／標籤／鄰清單／box 雜湊、精簡筆數與文化里範例。不含學區規則。測試會解碼新資料包逐欄核對，cell 忽略環起點；只有邊線依使用者決定重凍結。`test/fixtures/douliu-canonical-edges.json` 固定新邊線雜湊及新 city-data SHA，也固定移除邊線後與原版相同的完整 city-data SHA；邊線差異不得超出已量測的 542 筆改變、1 筆消失、2 筆新增及 1.6387 m 位移。另在沒有舊 JSON 或原始檔的獨立目錄執行舊 CLI，核對新完整 city-data 位元組 SHA。決定、量測方法、最大例與凍結參考見[順序決策報告](region-order-decision.md)。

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
