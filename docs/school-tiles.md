# 校址與 SCHOOL 校園色塊核對

一般建置已用有校名的「各級學校範圍圖」核對並補足校址，見[校園範圍定位](site-indexes.md#以官方校園範圍核對與定位)。本頁的圖磚工具保留供抽查線上圖層。

這項工具核對已收錄區域的每個可定位校區。校園色塊沒有個別校名，結果用於找出需要覆核的位置。確認校名、門牌或校門仍須查校方或主管機關證據。[國土測繪中心 WMTS](https://maps.nlsc.gov.tw/S09SOA/pro/Wmts_ajax_main.jsp)

## 重跑

先建置網站，再以 Python 3.10、Pillow 11.3.0、pyproj 3.7.1 執行。以下使用 uv 建立工具環境。已有這兩個套件的 Python 也可直接執行腳本。

```sh
uv run --python 3.10 --no-project --with pillow==11.3.0 --with pyproj==3.7.1 python scripts/audit-school-tiles.py --online
uv run --offline --python 3.10 --no-project --with pillow==11.3.0 --with pyproj==3.7.1 python scripts/audit-school-tiles.py
uv run --offline --python 3.10 --no-project --with pillow==11.3.0 --with pyproj==3.7.1 python test/school-tiles.py
```

預設從 `dist/coverage.json` 取得所有已收錄區域，讀取 `dist/schools.json` 的校級與校區。若讀取舊索引，使用 `site` 作為本校點。新索引以 `schoolCode`、`level`、校區 `id` 聯合識別，無坐標的分校也列入。報告為 `.build/school-audit/school-tiles.json`。可用 `--dist`、`--output`、`--cache` 指定輸入、輸出與快取。

預設快取目錄為 `~/.cache/taiwan-school-district-map/SCHOOL`。每個圖磚保存來源 URL、抓取時間（UTC）、PNG 原始位元組與 SHA-256。同一輪每張圖磚至多讀取一次。線上模式僅下載缺少的圖磚，循序請求，每次間隔至少 0.2 秒。離線模式只讀快取。每次重新讀取都會核對 URL 和雜湊。有意核對新圖層版本時，將 `--cache` 指向新的日期目錄，保留舊快取供重現。相同索引與相同快取會產生相同報告。

## 取樣與判讀

- 以 EPSG:3826 門牌或校區來源坐標轉至 EPSG:3857。矩陣為 GoogleMapsCompatible、z15、256×256 像素，列號由北至南。取包含點的像素（向下取整），在透明度至少 100 的像素記為 `inside`。若圖磚有校園色塊，但該像素的透明度低於 100，記為 `outside`。
- 報告逐點提供圖磚列欄、像素、透明度及當地地面解析度。像素中心至像素角的最大距離約為當地每像素地面公尺數的 0.707 倍。這僅是像素取樣誤差，校園製圖誤差和門牌坐標誤差另計。
- 無定位、無快取、整張透明或全圖無達門檻色塊、格式／校驗失敗與網路錯誤均記 `unchecked`，並保存原因。圖層未提供可用校園資料時，無法據此計算界外距離。
- 報告的 `inputSha256` 鎖定學校及收錄清單實際位元組；`tiles` 逐張列抓取時間、URL 與圖磚 SHA。校園圖層與 TGOS 街道底圖使用不同服務，須分別驗收。
