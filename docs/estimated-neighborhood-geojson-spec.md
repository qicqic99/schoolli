# 斗六市推估鄰界 GeoJSON 匯出規格

本規格定義如何把地圖已顯示的 50 公尺泰森色塊匯出供 GIS 查核。每個有面積的里鄰一筆 Feature，可有多個分離區塊與內環。資料使用者應能辨識官方里界來源、推估方法與留白原因。門牌查詢與學區判定仍依登記與公告。實作與驗收依工作票辦理；以下版本化精度例外已由使用者於 2026-12-09 明確批准。

## 建置入口與輸入契約

新增獨立命令 `npm run export:neighborhoods`，從專案根目錄以現有 `scripts/build-data.cjs` 重建 `.build/city-data.json`，再執行匯出器。以隨附快照及預裝的鎖版建置依賴即可斷網執行。維持 `npm run build` 與單檔 HTML 原使用方式，瀏覽器無須讀取 GeoJSON、載入 GIS 程式庫或連上 TGOS。

- 對每個 group 讀取正式里名 `g.name`、登記鄰清單 `g.neis`、里界 `g.ring`、種子 `g.sites`、色塊 `g.cells`。沿用建置器的里名校正。現行每里單一外環，未來官方來源若有多部件或孔洞，應使建置明確報錯並升級契約，避免只取第一環。
- 每個 `[i, flat]` 對應 `g.sites[i]` 的 `[x, y, n, flags, …]`。依地圖公式逐對重建 `[x + flat[j]/100, y + flat[j+1]/100]`，以公尺計算。里界直接用已四捨五入到公分的 `g.ring`。這是官方來源經投影與公分量化的顯示里界，與原始經緯度向量有微小差異。v1 一律以它作為裁切及驗收遮罩，以重現畫面範圍。保留種子原有小數位；重新量化絕對座標會改變幾何。[現行資料建置](../scripts/build-data.cjs) · [畫面色塊與裁切](../src/city-app.js)
- 只消費已算好的 cell。現行 A 模型採 40 邊形近似 50 公尺圓盤，界外與同址跨里鄰的種子篩選、候選點切割均由既有建置器負責。`g.edges` 只包含部分線段，不能用來組面。驗證索引有效且唯一、鄰號為登記清單中的正整數、種子符合 `(flags & 3) === 0`、偏移成對且為有限整數、座標有限。逐里核對 cell 的索引集合恰等於所有合格 site 的索引集合，遺漏也視為輸入錯誤。遇錯回報里、鄰與 cell 索引。
- 本版來源為 115/09/01 雲林縣門牌 01 分檔與 VILLAGE_NLSC_1151126。40 里、835 登記里鄰、829 個有種子里鄰與 44,769 個位置是核對此版輸入的基準。六個無種子鄰從登記清單與 cell 鍵差集取得，逐鄰登錄原因與數量。[專案來源與版本](../README.md) · [六鄰門牌查核](government-data-audit.md)

<a id="approved-precision-policy"></a>
## 已批准精度政策：metric-grid-1e-6-v1

使用者已批准「允許格網正規化與差異報告」。只允許 GEOS `set_precision(raw_metric, grid_size=0.000001 m, mode=valid_output)`，沒有任意 buffer、make_valid、簡化、補洞或其他修補授權。順序固定：原精度種子重建 source cell → 每 cell 與**原始公分量化顯示里界**相交 → 同里同鄰聯集為 raw metric → 對 raw 結果採 1 微米格網得 normalized metric。正式 GeoJSON 由 normalized metric 轉換；不得提前正規化種子、cell 或官方遮罩。

原始正面積部件、洞與細縫完整保存在 raw metric 附檔。格網正規化可能合併部件、消除極小洞或細縫；逐里鄰保存 raw／normalized 部件數、洞數、面積、周長、雙向面積差與邊界距離，不能只報 aggregate。不得宣稱被刪除邊界全部移動 ≤1 微米，也不得將所有微洞都當作已證明的浮點 artifact。若整個有正面積的登記鍵在正規化後消失，v1 建置須停止並定位，不能悄悄改列無種子或裁空。

原規格 0.001 m 等座標交換容差改為比較 **normalized metric → 最終 GeoJSON**；raw → normalized 的改變以獨立全量報告揭露，不套用該數值一致性門檻。洞／部件保存要求在 normalized metric → 最終 GeoJSON 間仍全部適用。原始嚴格方案及數值決策證據見[精度決策](../.scratch/estimated-neighborhood-geojson/02-precision-decision.md)。

附檔包含原始 EPSG:3826 米制 JSON、normalized 米制 JSON 與逐鄰差異報告。米制 JSON 不是 RFC 7946 GeoJSON。三份附檔皆含原始快照 SHA、引擎及政策版本；不含目前時間、機器路徑或效能量測。以內容雜湊產生固定 generation-id，先寫入並驗證不可變附檔，再由 metadata 的相對路徑／SHA 引用。主 GeoJSON 為最後原子替換提交點；失敗保留舊主檔及其可解析附檔。

## 米制運算與拓撲

1. 在 TWD97 / TM2 zone 121（EPSG:3826）檢查並閉合各環，可去除連續重複點及重複的結尾。先辨識完全共線或不足三個不同點的退化 cell，記錄為零面積。自交、非有限數或無法確認的拓撲錯誤須停止並定位，避免將鞋帶面積恰為零的蝴蝶結誤當作共線。里界必須是有效且有面積的遮罩。
2. 每個 cell 與**所屬里**做 intersection，留下所有正面積面及其洞。交集可含線、點或空集合，逐 cell 統計純接觸與空交集。針對同一 `(g.name, n)`，對裁切後的全部面做 union，再依外環與所屬內環組面。一個面為 Polygon，兩個以上為 MultiPolygon。僅角點相接且外殼獨立時保留各自區塊。同里不同鄰及同號不同里各自保留。
3. 保留 union 後的空洞、正面積細片與分離島。若同鄰另一個面覆蓋原洞，依聯集的實際覆蓋消除該洞；洞中仍有獨立同鄰島時，島應另成部件。raw metric 不得用凸包、補洞、緩衝、簡化、吸附或面積門檻修補；其後僅允許上述已批准格網步驟。原 cell 的獨立公分量化可能在異鄰之間留縫或造成重疊；兩鄰對同一小面積均有覆蓋時，兩筆都保留。診斷分別比較各鄰與原 cell 的聯集，並彙整全里覆蓋、留白與異鄰交疊。交疊報表需標明是成對面積或重複覆蓋量，以免三重覆蓋重計。
4. 有種子但裁後無面的里鄰列為 `no_positive_area_after_clip` 並附 cell 原因統計；無種子列 `no_seed`。兩者都省略 Feature。正面積面在 raw 階段無故消失，或 normalized 面因轉檔、捨入或驗證失敗而消失，屬建置錯誤。已批准格網引起的逐部件／洞改變另列完整報告。

## 座標交換與建置工具

輸出依 RFC 7946 採 WGS 84 十進位度、二維 `[longitude, latitude]`，不寫 `crs`。轉換需固定適用臺灣的 EPSG:3826 至 OGC:CRS84 operation、適用範圍、公布精度與函式庫版本。用 PROJ 的 `projinfo -s EPSG:3826 -t OGC:CRS84 --bbox 120,23,121,24` 查核候選，拒用未註明的 ballpark fallback；v1 指定反投影至 TWD97 後採 EPSG:3830「TWD97 to WGS 84 (1)」零平移近似，最後依 CRS84 排列軸序；在 metadata 明列其 1 m 標稱精度、實際 operation 與 PROJ 資料庫版本。現有 `projection.cjs` 僅實作 GRS80 反投影，不能單靠該函式宣告已轉 WGS 84。以固定獨立控制點與同一 operation 的參考值驗證軸序與數值。數值回轉誤差與大地基準轉換本身的標稱精度分開記錄。[RFC 7946 §§3.1、4](https://datatracker.ietf.org/doc/html/rfc7946) · [PROJ 資料庫的 EPSG:3830 記錄](https://github.com/OSGeo/PROJ/blob/master/data/sql/helmert_transformation.sql#:~:text=TWD97%20to%20WGS%2084) · [PROJ 操作查核](https://proj.org/en/stable/apps/projinfo.html)

外環逆時針、洞順時針，首尾寫入相同數值，閉合後至少四個位置。優先保留可還原雙精度的 JSON 數字；若縮減位數，應重新讀取最終位元組、投影回公尺，驗證拓撲與偏差，保留每個正面積部件與洞。若長邊轉投影後的直線插值超過驗收容差，沿原米制線段決定性加密，再執行同樣驗證。[RFC 7946 §3.1.6](https://datatracker.ietf.org/doc/html/rfc7946#section-3.1.6)

優先試用 Node 建置工具 polyclip-ts 的 intersection、union，搭配建置依賴 proj4（Proj4js）明訂 TM2/GRS80 來源與零平移參數、WGS84 目標和經緯軸序。實作時須先以鎖版 PROJ 的上述 operation 對照結果驗證，兩個 Node 套件版本納入 lockfile。可維持本案 Node 操作習慣，但布林庫不負責 CRS 或完整有效性查驗，需以全市案例量測時間、記憶體並檢查數值例外。替代方案為 Python Shapely／GEOS 配合 pyproj，可用有效性與差集工具直接驗收，須額外鎖定 Python、原生引擎與 PROJ 資料版本。先以文化里和極小細片比較；若 Node 產生拓撲錯誤，優先定位並以 GEOS 交叉驗證，再決定建置方案。兩方案都只在建置端運行。[polyclip-ts 專案](https://github.com/luizbarboza/polyclip-ts) · [Shapely union_all 與精度行為](https://shapely.readthedocs.io/en/stable/reference/shapely.union_all.html)

## 交付格式

單一檔案 `dist/douliu-estimated-neighborhoods.geojson`，根物件為 FeatureCollection。內附 `metadata` 作為 RFC 7946 foreign member，包含 manifest，確保幾何與無輸出原因一起發佈。GIS 若略過 metadata，仍能透過每筆 Feature 的 `boundary_type` 辨識「推估鄰界」。以下為格式示例，幾何與數量均為虛構。

```json
{
  "type": "Feature",
  "id": "douliu/文化里/1",
  "properties": {
    "village": "文化里",
    "neighborhood": 1,
    "boundary_type": "推估鄰界",
    "method": "bounded_voronoi_50m",
    "seed_count": 2
  },
  "geometry": {
    "type": "Polygon",
    "coordinates": [[[120.54,23.70],[120.541,23.70],[120.54,23.701],[120.54,23.70]]]
  }
}
```

`id` 由固定專案前綴、NFC 正規化的正式里名與十進位鄰號組成。來源快照未保存官方 VILLCODE，此鍵只保證同名同號跨次建置穩定；遇里名含分隔符或正規化後重複須報錯。`seed_count` 是該鍵輸入 cell 數。metadata 至少記錄：

- schema 版本、方法／半徑、座標操作、精度政策、套件與引擎版本；兩份輸入 JSON 原始位元組 SHA-256、官方來源名稱與版本、city-data SHA-256。
- 全市與逐里登記鄰數、種子數、有面 Feature 數，以及 `omitted` 陣列（里、鄰、上述原因、種子數）。應能逐一核銷所有登記鍵。另列各里覆蓋、留白、異鄰重疊面積（平方公尺），退化／裁空 cell 數及異常索引，以供稽核。
- 固定 UTF-8、鍵順序、里名排序（按 Unicode 碼點）及數字鄰序。環方向固定後從字典序最小的循環序列起筆，按座標序列排序洞與部件。固定 union 輸入順序，匯出檔不寫目前時間或機器路徑。先在同目錄唯一暫存檔寫完整並驗證，再原子 rename 取代成品；失敗結束碼非零，清理該次暫存且保留上一版成品。

## 驗收與交接

| 層次 | 驗收方法與判定 |
| --- | --- |
| 幾何單元 | 合成凹形里界將一個 cell 切成兩塊；四周同鄰成環包住留白或另一鄰；同鄰另一面覆蓋原洞、洞中有島、洞與外殼在邊上相通成缺口；同鄰共邊消除內部接縫、只在一點相接；同號跨里各一鍵；穿越里界、沿界線及單點接觸、整格在外、退化與自交分流。對照手算面積、部件與洞數，以及洞內、島內及留白位置。另以極小正面積島、縫及異鄰重疊驗證保留；導致小島或環消失的低精度輸出必須失敗。 |
| 座標與序列化 | 設長邊案例使端點回轉吻合但經緯度線段中點超標，驗證能檢出並加密修正。以參考控制點核對座標次序，經緯度落在斗六附近。重新解析完整成品，逐環檢查閉合、方向、有限數、有效性及內環歸屬；逐鄰逐部件比對投影前後的洞數、面數與對應覆蓋。相同快照、鎖版工具與設定建置兩次，位元組 SHA-256 相同。模擬非法索引及驗證失敗，核對前版成品仍可讀。 |
| 全市面積與包含關係 | 用獨立引擎／參考運算重建每個里鄰的原始參考面 raw R = 里界 ∩ union(該里鄰來源 cells)，另按已批准政策建立 normalized R；raw 與實作 raw／normalized 附檔均需核對。最終數值一致性以 normalized R 比較。沿最終 GeoJSON 每條經緯度直線按參數等距取樣，回投影各樣點至 3826，重建獨立比較面 O。細分每段直到米制弦長 ≤ 10 m，且再對半加密時四分點、中點及四分之三點到米制弦的最大偏差 ≤ 0.0001 m；臨近門檻時繼續對半細分至判定穩定，超過遞迴上限則報錯。以同樣方式抽查長邊內側，不得只反投影端點。取得 O 後，逐鄰量測 O 超出里界的面積及最遠距離，並分列 O−R 與 R−O、對稱差與周長。逐里及全市再比對所有鄰的聯集、留白與異鄰重疊；總面積相近不足以抵消不同位置或不同鄰的錯誤。 |
| 容差與失敗處理 | 建議初始門檻為回投影後邊界雙向最大偏移 0.001 m、逐鄰對稱差面積至多 0.001 m × 參考面總周長（含洞）＋0.000001 m²；超里界部分也須落在里界外側 0.001 m 帶內。此為待用實際資料校準的數值一致性門檻，不代表官方位置精度。面積門檻不可用來略過部件或洞數變化。若超標，報里鄰、實際量值、原 cell／部件與轉換前後差異，先定位原因再審查門檻變動。 |
| 全市盤點與地圖回歸 | 核對 40 里，逐里滿足「登記鍵 = 有面鍵 ∪ 列明原因的無面鍵」且互斥；核對本版六個無種子鄰與文化里的來源 cell。分別列出實際 Polygon、MultiPolygon、部件、洞及空結果數，835／829 不作為硬編的成功 Feature 數。執行新增匯出測試及既有 `npm run build`、`npm test`，記錄離線門牌、衝突、社口里道路條件及學區回歸。TGOS 線上圖磚另記實機狀態。 |

實作交付時應附實測時間、產物大小、最大偏差與對應里鄰、六鄰清單及有種子卻無面的所有案例。獨立審查以原需求、產物、差集與測試交叉核對，再決定是否可發佈。
