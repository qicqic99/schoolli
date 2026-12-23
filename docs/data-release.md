# 版本化資料包

本版資料日期為 2026-12-23。打包與下載使用 Python 3.10 以上版本的標準函式庫，網站建置使用 Node.js 24。在專案根目錄執行。公開範圍由[發行政策](../scripts/data-release/policy.json)的 `publicFiles` 與 `publicHashes` 決定。全國包由 `manifest.json`、`shared.zip` 與 20 個縣市 ZIP 組成。每份 ZIP 都附來源與授權文件。學區規則涵蓋 16 縣市 288 區，其他地區可使用基礎資料。

## 使用公開包

資料放在 GitHub Release [`data-2026-12-23`](https://github.com/qicqic99/schoolli/releases/tag/data-2026-12-23)。下載器先找 `.data-release/public/pack/manifest.json`，沒有時改用[發行政策](../scripts/data-release/policy.json)的 `downloadUrl`，並以[同版可信清單](../releases/2026-12-23/manifest.json)核對來源。`--manifest` 可指定其他本機路徑或 HTTPS 鏡像。

```sh
npm ci
npm run data:download -- --county 10017 --out .data-release/example
npm run data:verify -- --input-dir .data-release/example
npm run build:public -- --input-dir .data-release/example
npm run preview:public
```

若需要完整公開範圍，省略 `--county`。一次指定多個縣市時重複 `--county`。每次還原請使用尚未存在的目錄。預設還原到 `.data-release/public/download`，驗證及建置時可省略 `--input-dir`。驗證完成前不會寫入目標目錄。

## 維護者打包

具備原始輸入及已核對的校址對照時才可打包。同一版本須維持資料及顯名文件一致，內容變更須重新審核。打包輸出目錄必須尚未存在，可用 `--out` 指定另一個位置。

```sh
npm run data:pack
```

輸出位於 `.data-release/public/pack`，命令會印出 manifest 的 SHA-256。需要指定不同的可信版本時，請先透過獨立管道確認其雜湊並設為 `MANIFEST_SHA256`。

```sh
npm run data:download -- --manifest .data-release/public/pack/manifest.json --sha256 "$MANIFEST_SHA256"
```

遠端下載使用 HTTPS，本機測試可使用 localhost 或回送 IP 的 HTTP。下載器以指定的 manifest **原始網址**為基準組合各 ZIP 網址，讓每個檔案都能獨立轉向 HTTPS 下載位置。請使用具版本的發行目錄，勿使用只轉送 manifest、同目錄卻沒有提供 ZIP 的別名。下載器逐層核對 manifest、ZIP 和各檔案，並比對同版程式的顯名文件。

## 僅供本機的全國還原驗證

打包與還原均須指定 `--scope local-only`。此範圍包含本快照已收錄 20 縣市的網站輸入與公告轉寫，含待確認權利的資料。僅供既有資料持有人在本機驗證，請勿上傳或散布。宜蘭待辦、工作草稿及未識別檔案均排除。還原樹中的 `data/` 可供獨立專案副本建置並執行 `npm run test:quick`。開發用的 `npm test` 另需原始工作區中的宜蘭待核對規則，請保留其缺檔檢查。兩種範圍各用不同預設目錄及 manifest 範圍值。

```sh
npm run data:pack -- --scope local-only
# 將剛才印出的可信清單雜湊指定給 LOCAL_MANIFEST_SHA256
npm run data:download -- --scope local-only --manifest .data-release/local-only/pack/manifest.json --sha256 "$LOCAL_MANIFEST_SHA256"
npm run test:release
```

在同版程式及 Python/zlib 環境重打同一批資料會得到相同位元組。ZIP 使用固定時間及排序，manifest 使用固定排序。公開範圍、版本與白名單必須與下載工具版本相符。

## 以單區或全國資料重建

自行在可信本機打包時，可直接從剛產生的檔案取得雜湊。以下命令還原雲林縣已核准的區域快照，並以 10009140 為例，使用同一份還原資料中的門牌、村里界和公告規則重建學區判讀。

```sh
manifest=.data-release/public/pack/manifest.json
pin=$(sha256sum "$manifest" | cut -d' ' -f1)
npm run data:download -- --manifest "$manifest" --sha256 "$pin" --county 10009 --out .data-release/yunlin
npm ci
node scripts/build-region.cjs \
  --input .data-release/yunlin/data/regions/10009140/input.json.gz \
  --rules .data-release/yunlin/data/district-rules/yunlin-115/rules.json \
  --output .build/release-demo/10009140-with-rules.json
```

全站建置需要各區快照、學區規則、人工校址查證、道路門牌統計及其他共用索引輸入。全國公開包只包含核准清單。已有本機完整包時，可在另一個相同版本的程式副本中重建全站。以下用已還原且核驗完成的資料。

```sh
(
set -e
git clone . ../schoolli-local-rebuild
cp -a .data-release/local-only/download/data ../schoolli-local-rebuild/data
cd ../schoolli-local-rebuild
npm ci
npm run build
)
```

每個 ZIP 都附授權與顯名文件。私用 ZIP 以 LOCAL-ONLY- 開頭，下載器僅接受本機路徑。HTTPS 下載支援導向另一個 HTTPS 位址，仍會對照同一份可信 manifest 驗證。sha256sum 也可用 macOS 的 shasum -a 256 代替。


## 公開資料與檔案驗證

本版公開包涵蓋 352 區的門牌與里界快照。140 區的原始校址對照僅供本機使用。打包器先比對 policy.json 的 publicHashes 與原始檔，再從獨立 config.json 及快照內嵌 config 移除 schoolAddressMappings 欄位，以固定 gzip 表頭重建 input.json.gz 並更新 input-manifest.json。快照中的門牌、座標、來源與例外紀錄保留原始 JSON 表示。下載器對照獨立的 transformed-sha256.json 鎖定轉換後檔案，並查驗區域內部 manifest 與來源雜湊。重打這 140 區時須使用能重現相同 gzip 結果的 Python/zlib 環境。

manifest 的 packages 逐包列出 filename、regionCount、layers、壓縮檔與內容 SHA-256。regionCount 計算含門牌快照的鄉鎮區數，layers 依資料目錄標示類別。公告規則涵蓋 16 縣市 288 區，逐件依據見[公告來源清冊](data-sources/district-announcements.md#發行範圍複核)。臺北市、新竹市、屏東縣及臺東縣仍須自行取得有權使用的公告規則。顯名文件由發行者維護，同一發行版本的文件雜湊記在 manifest，每個 ZIP 均隨附。publicHashes 記錄已核准的原始資料版本。

例如還原基隆公開包後，可單獨執行下列命令產生含公告判讀的區域輸出。

```sh
manifest=.data-release/public/pack/manifest.json
pin=$(sha256sum "$manifest" | cut -d' ' -f1)
npm run data:download -- --manifest "$manifest" --sha256 "$pin" --county 10017 --out .data-release/keelung
node scripts/build-region.cjs --input .data-release/keelung/data/regions/10017010/input.json.gz --rules .data-release/keelung/data/district-rules/keelung-115/rules.json --output .build/release-demo/10017010-with-rules.json
```

## 驗證已還原的公開資料

執行 `npm run data:verify` 驗證預設公開還原目錄，或使用 `npm run data:verify -- --input-dir <還原目錄>`。下載器的 installed-counties.json 記錄所選縣市；驗證器以同版政策、轉換後雜湊及專案顯名文件重驗共用包和所有選定縣市，拒絕缺漏、額外檔案或符號連結。舊版下載結果須重新還原至新目錄。程式呼叫可執行 `python3 scripts/data-release/release.py verify --input-dir <還原目錄>`，成功時 stdout 為 JSON，counties 為已安裝縣市代碼，ruleCounties 為附有公告規則的縣市代碼。

## 使用已封版的公開清單

將同版完整公開包放入 `.data-release/public/pack/` 後，直接執行 `npm run data:download`。程式從 `releases/2026-12-23/manifest.json` 計算可信 SHA-256，再核對資料包內的 manifest。手邊沒有資料包時，同一指令會從 GitHub Release 下載。有可信的同版完整原始資料時亦可自行執行 `npm run data:pack`。使用鏡像時以 `--manifest` 指定網址，仍套用同一份內建信任值。私用包須明確指定 `--sha256`。不同壓縮環境若產生有效但不同的 manifest，應獨立確認發行者提供的 SHA 後再手動指定。

版本輪替由維護者先審核來源與授權，逐檔更新 policy.json 的原始雜湊、必要的轉換清單與 transformed-sha256.json，並更新版本及隨附文件。重建公開包、驗收全部內容與轉換後 SHA，再人工複製該次公開 manifest 到 releases/新版本/manifest.json，更新 `downloadUrl`，將政策與可信清單一起交付。打包與下載命令皆不會更新可信清單。

## 全國公開包單檔攜帶

將封版公開分片放入 `.data-release/public/pack/` 後，執行 `npm run data:bundle`。命令依程式內同版可信清單核對檔名、大小及 SHA-256，產生 `.data-release/SchoolLi-2026-12-23.zip`。外層含 `manifest.json` 與 21 個原樣 ZIP。輸出檔案須尚未存在，可用 `--input-dir`、`--out` 指定其他目錄或檔名。

接收端請先核對[本版說明](../releases/2026-12-23/README.md)中的全國單檔 SHA-256。使用同版程式，解開外層到新的目錄，再執行公開資料還原與驗證。建置期間請勿更新還原目錄。

```sh
mkdir .data-release/received &&
python3 -m zipfile -e .data-release/SchoolLi-2026-12-23.zip .data-release/received &&
npm run data:download -- --manifest .data-release/received/manifest.json --out .data-release/verified &&
npm run data:verify -- --input-dir .data-release/verified
```

## 發布到 GitHub Releases

Release 標籤使用 `data-<資料日期>`，附件為 `manifest.json`、21 個分片 ZIP 與全國單檔。下載器以 manifest 的網址為基準尋找同目錄的 ZIP，因此附件檔名不可更動。發布後以乾淨副本執行 `npm run data:download -- --county 10017`，確認公開網址可用。已發布的附件不覆寫，內容有變更時建立新的資料日期與標籤。

## 發布到 GitHub Pages

線上網站是 <https://qicqic99.github.io/schoolli/>，內容為公開資料包的 16 縣市 288 區。

- **大小**：GitHub Pages 的網站上限為 1 GB。公開建置約 2.2 GB，將 JSON 壓縮後約 351 MB。
- **流量**：每月彈性上限為 100 GB。實測首次查詢一筆門牌約下載 2.6 至 7 MB。
- **建置位置**：全國建置約需 21 GB 記憶體，超過 GitHub 執行環境的 16 GB，因此在本機建置。
- **可信版本**：[releases/site.json](../releases/site.json) 記錄 Release 標籤、檔名、SHA-256 與建置所用的提交。[Pages 工作流程](../.github/workflows/pages.yml)核對雜湊後才發布。

更新步驟：

1. 還原全部公開資料，提交網站程式後執行建置。

   ```sh
   npm run build:public
   npm run test:public
   npm run build:pages -- --archive .data-release/SchoolLi-site-<日期>.tar
   ```

2. 以 `npm run preview:pages` 檢查成品。
3. 建立標籤為 `site-<日期>` 的 Release，附上封存檔。已發布的附件不覆寫。
4. 更新 `releases/site.json` 並推送到 `main`，工作流程會自動發布。

要退回前一版時，將 `releases/site.json` 改回舊內容再推送。
