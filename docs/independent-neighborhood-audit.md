# 獨立全市 GeoJSON 驗收

`npm run audit:neighborhoods` 從原始 `.build/city-data.json` 重算每個 cell，驗收 `dist/douliu-estimated-neighborhoods.geojson` 的實際位元組及三份附檔。它不匯入生產匯出器、worker、座標轉換或驗證程式。參考程式與驗收器使用鎖版 Shapely／GEOS／pyproj；這是獨立程式與資料重算，沒有聲稱是不同原生引擎。

## 安裝與執行

先依 README 建立 `.build/geojson-venv`。本驗收自己的 `scripts/neighborhood-audit/requirements.txt` 鎖定相同版本；Python 必須為 3.10.12，原生 GEOS 3.13.1、PROJ 9.5.1、EPSG v11.022、PROJ-data 1.20，不符時停止。`PROJ_NETWORK=OFF`，安裝完成後不需要網路。可用 `DOULIU_GEOJSON_PYTHON` 指定相同鎖版環境。

```sh
npm run export:neighborhoods
npm run audit:neighborhoods
npm run test:neighborhoods:audit
```

重型全市驗收與故障注入測試保留為獨立命令，不併入 `npm test`。一般匯出、建置與瀏覽器回歸仍執行 `npm run build`、`npm test`。

公開 CLI 可指定成品、報告與參考輸出位置：

```sh
node scripts/audit-neighborhoods.cjs \
  --geojson /absolute/delivery/douliu-estimated-neighborhoods.geojson \
  --report .build/neighborhood-audit/validation.json \
  --reference-prefix .build/neighborhood-audit/reference
```

`--city-data`、`--repo` 預設為本工作樹；後者決定原始 `data/addresses.json`、`data/villages.json` 的校驗位置。主檔必須是 citywide scope，且附檔相對路徑必須可從主檔旁解析。每次執行都重建參考，不信任先前存在的 SQLite／JSON。相同輸出 prefix 不可同時被多個程序使用。成功退出碼 0，失敗退出碼 1，兩者都寫 JSON 與相鄰 Markdown；失敗報告包含原因與已完成的鍵。

只重算獨立參考時，可直接執行：

```sh
.build/geojson-venv/bin/python scripts/neighborhood-audit/reference.py \
  --city-data .build/city-data.json --repo . \
  --out-prefix .build/neighborhood-audit/reference
```

此入口只產生參考，不能代替最終 GeoJSON 驗收。

## 幾何與數值判定

參考計算依原始 site 小數及 cell 公分偏移還原每格，逐格與原 `g.ring` 相交，按 cell 索引順序聯集，再且僅再執行一次 `set_precision(1e-6, valid_output)`。逐格索引集合必須等於所有合格 site；自交、缺格或非法輸入會停止。每鍵 raw／normalized WKB、部件／洞明細、差集、格網改變與來源 cell 索引都保留於 JSON／SQLite。原始與 normalized 米制附檔以 canonical 座標內容核對，單部件的 Polygon／MultiPolygon 容器差異依實際部件處理。

最終成品重新解析後，先核對全體登記鍵、Feature／omitted 互斥核銷、推估標示、ID、seed_count、manifest 索引、來源及全部附檔 SHA／大小。再以獨立固定 PROJ pipeline 將最終**經緯度直線**分段回投影。每段檢查四分點、中點與四分之三點，直到米制弦長 ≤10 m、觀察到的弦偏差 ≤0.0001 m。接近門檻會用更細弦長／弦差重算，無法穩定或超過深度上限則失敗。

每鍵 normalized→output 必須保留部件與洞的一對一位置對應，取樣雙向邊界 Hausdorff ≤0.001 m，對稱差 ≤0.001 m × normalized 含洞周長 + 0.000001 m²，超出原里界的部分須位於原 mask 的 0.001 m 外側帶。緩衝只用於診斷外側容差帶，不修改來源、參考或輸出。長邊內側另抽查覆蓋位置。raw→normalized 的拓撲／面積及被移除邊界差異獨立揭露，不套用 normalized→output 的容差。

浮點 overlay 量測同時列 world 與共同 local translation；平移前核對每個 ordinate 的 Sterbenz 條件，不改儲存幾何。保留 O−R、R−O、獨立 symmetric difference、net-area 與 partition residual，不以差集相加假造對稱差。逐里及全市同時報覆蓋、留白、原 mask 超界與 multiplicity excess（k 重覆蓋計 k−1 份）。`sum_of_villages` 是逐里相加，`spatial_union` 才是真正全市空間聯集，並提供 normalized／output 聯集差集。

## 證據與限制

`.build/neighborhood-audit/` 內包含完整 `validation.json/.md`、835 鍵的 `reference.json`、WKB `reference.sqlite` 及效能 `reference.run.json`。這些大型產物由 Git 忽略，重跑可重建；票 04 的摘要與校驗清單會留在 `.scratch/estimated-neighborhood-geojson/`。

Hausdorff 使用 GEOS `densify=0.25` 的離散取樣，弦差也是有限檢查點的觀察量；兩者都不是連續精確最大值或上界證明。格網不保證所有邊界只移動 1 微米。GEOS 浮點布林運算仍有面積恆等式殘差。數值交換門檻不代表官方位置精度；來源位置精度未知，EPSG:3830 的名義 datum operation 精度仍為 1 m。TGOS 線上圖磚須另做實機驗證。
