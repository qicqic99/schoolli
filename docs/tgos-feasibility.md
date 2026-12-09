# TGOS 與政府圖資用於斗六市鄰界推估的可行性

查核日期為 2026-12-09（民國 115 年 12 月 9 日）。TGOS Lite 可保留作為線上底圖，正式地址定位或批次比對可用於抽查有疑義的門牌。可運算的道路、河川及區塊幾何應從有明確授權的向量圖資取得。本次查核官方文件與目錄，未申請服務、執行門牌定位或取得永昌東街向量樣本，現階段無法確認可免費、全自動產製含該路段的成果。學區仍依公告及門牌登記判定，鄰界推估仍有待和核定資料比對。[TGOS Lite 說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro) · [臺灣通用電子地圖成果供應](https://www.nlsc.gov.tw/cp.aspx?n=10731) · [115 學年度學區公告](https://education.ylc.edu.tw/News_Content.aspx?n=1334&s=355382)

## TGOS 各服務的用途

| 服務 | 可用於本專案的能力與限制 |
| --- | --- |
| **TGOS MAP API Lite** | 官方提供共用的推廣版識別碼和金鑰，免註冊申請且可免費使用。開放類別涵蓋地圖、標記、資訊視窗、點、邊界框及事件等，清單未列正式版定位類別 `TGLocate`、`TGLocator`，也未列進階的線面和 WFS 套疊類別。現行畫布可疊加專案自行備妥的幾何。[Lite 說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro) · [Lite 參考手冊](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Reference/LiteReference) |
| **TGOS MAP API 正式 Web 版** | 免費申請，按核定的 Domain/IP 驗證，使用申請取得的 AppID/APIKey。部分進階圖資另有申請及對象限制，內政部 FAQ 說明申請的 IP/Domain 須為境內。可做門牌、道路、行政區等定位，並能套疊線面及有權使用的 WMS、WMTS、WFS 等服務。道路定位回傳所查道路的中心位置，Web 手冊對定位結果中的圖徵幾何標示為僅限行政區定位，無法用道路定位取代道路向量下載。[Web 申請說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Application) · [開發人員指南](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Intro) · [內政部 FAQ](https://www.moi.gov.tw/News_toggle3.aspx?PageSize=30&_Query=8aad0325-4cff-40ef-8903-22b6257c01a1&n=174&page=50&sms=9015) · [定位說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Locate) · [Web 參考手冊](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Reference/webapi) · [圖層套疊說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Overlayer) |
| **TGOS 批次地址比對** | 政府服務入口網列會員註冊、服務申請、審核、取得專用金鑰及收信下載成果。入口網列每日 10,000 筆及作業時間 72 小時。以 56,579 筆逐筆送件至少跨 6 個每日額度，實際時間和結果由服務決定。入口資料未說明批次輸出的鄰別及精度欄位，須先看當期格式與小批樣本；每日額度只適用此申辦項目。[批次申辦流程](https://www.gov.tw/News_Content_2_371654) |
| **TGOS 全國門牌地址定位網路服務** | 內政部 FAQ 另列介接授權申辦流程及開發文件。國土測繪圖資服務雲另有同名服務，其介接頁另訂適用對象。選服務時應依實際服務端與申請頁確認資格、回傳結構、配額及成果可保存與使用的範圍。[內政部 TGOS FAQ](https://www.moi.gov.tw/News_toggle3.aspx?PageSize=30&_Query=8aad0325-4cff-40ef-8903-22b6257c01a1&n=174&page=6&sms=9015) · [國土測繪圖資服務雲介接說明](https://maps.nlsc.gov.tw/S09SOA/pro/intro.jsp) |

### 門牌定位的回傳資料

正式 Web 參考手冊列出 `formattedAddress`、`addressComponents`、`types` 和定位幾何。地址結構有 `village` 與 `neighborhood`（鄰數）。`types` 表達回傳類別，例如門牌 `STREET_ADDRESS` 或門牌內插 `INTERPOLATED`。幾何的 `locatorLocation` 表達定位方式，例如 `ROOFTOP`（手冊稱準確定位）、`RANGE_INTERPOLATED`（區間內插）、`GEOMETRIC_CENTER`（幾何中心）和 `APPROXIMATE`（近似位置）。這些類別未附逐筆公尺誤差，實際可用精度需與來源點位及現地資料比對。服務文件也提供完全比對、模糊比對與是否可忽略鄰的選項示例，應以所用服務的當期契約為準。[Web 參考手冊](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Reference/webapi) · [地址定位服務參數說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/ios/AddrLocate)

先以含路、段、巷、弄、號及附號的完整門牌查詢，保留輸入、完整回傳地址、比對方式、回傳里鄰、座標系統、定位方式及查詢日期。比對到別的門牌、缺鄰、內插或中心點可列待核；相同地址在不同來源有同一座標也不代表來源彼此獨立。反查「最近門牌」回答的是最近的地址，不能據以認定任意座標屬於該門牌的登記鄰。登記有差異時，可回到戶政及有生效日期的公告核對。[TGOS 定位說明](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/Locate) · [戶政司村里街路門牌查詢](https://www.ris.gov.tw/app/portal/3053) · [斗六戶政門牌專區](https://douliouhousehold.yunlin.gov.tw/News_Link.aspx?n=18152&sms=19471)

## 道路、河川與區塊向量的來源

| 來源 | 取得方式、版本與永昌東街查核 |
| --- | --- |
| **國土測繪中心臺灣通用電子地圖完整向量** | 有道路中線 `ROAD`、一般道路面 `ROADA`、河川面 `RIVERA`、河川中線 `RIVERL` 及區塊面 `BLOCK`。SHP 依 1:5,000 圖幅供應，可申購斗六範圍，費用與可用範圍依加值型或非加值型等條件。服務雲也列同類 WFS，臺灣通用電子地圖 WFS 限政府機關及學術單位（短期分析研究）申請。115/12/08 的公告是 115 年 11 月部分圖磚及圖資更新，不能據此判定斗六各圖幅或單一路段的版本。完整向量有本案所需道路類別，但永昌東街實際線形、路段完整性與更新日期未核到。若成果要隨單檔 HTML 發布，須依用途確認原始或衍生幾何的公開權利。[圖層規格](https://www.nlsc.gov.tw/cp.aspx?n=10702) · [測繪圖資供應](https://www.nlsc.gov.tw/cp.aspx?n=1549) · [收費標準](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=D0060114) · [WFS 介接資格](https://maps.nlsc.gov.tw/S09SOA/pro/intro.jsp) · [WFS 圖層清單](https://maps.nlsc.gov.tw/S09SOA/pro/Wfs_ajax_list.jsp) · [115 年 11 月更新公告](https://www.moi.gov.tw/News_Content.aspx?n=2&s=343774) |
| **免費開放的道路子集** | 國道及省道路中線免費、政府資料開放授權條款第 1 版，目錄詮釋資料更新為 2026-11-11，SHP 另從 e 商城下載。這個分級子集不能當作斗六市區道路全圖。115/12/08 公告的免費局部更新 SHP 列五處工程，未列永昌東街。高公局另有主要公路資料，涵蓋部分主要市區道路，目錄詮釋資料更新為 2025-06-06，未確認其中有永昌東街幾何。[國省道開放資料](https://data.gov.tw/dataset/73232) · [115 年 11 月局部更新項目](https://www.moi.gov.tw/News_Content.aspx?n=2&s=343774) · [高公局主要公路路網](https://data.gov.tw/dataset/72417) |
| **交通部 LinkID／TDX** | 路段編碼含主要道路和市區道路，原則每年更新。交通部提供路名查詢、道路線段匯出入口及 TDX 介接，實體路網由國土測繪中心申購。本次查到新版官方工具公告（2026-07-02）及查詢介面，未實際匯出永昌東街或核到該路段版次與匯出授權。若取得資料，須檢查市區道路各路段的完整性、路口接續，以及雙向分線是否能整理成一條符合研究目的的參考線。行車線及其中心僅供幾何參考，學區分界仍需教育處確認。[國土測繪中心供應說明](https://www.nlsc.gov.tw/NLSC_Content.aspx?n=11987&s=337490&sms=9680) · [交通部路段查詢](https://link.motc.gov.tw/) · [TDX 新版查詢及匯出工具公告](https://tdx.transportdata.tw/news/detail/9cf566a3-a2d7-4a23-af8e-4372c9f4e0a4) |
| **水利署及雲林縣河川資料** | 水利規劃分署的流域基礎地圖包混合 SHP 與線上 WMS/WMTS，採用前須核對個別圖層的日期、權利和幾何語義。水利署的「排水基本資料」免費且採政府資料開放授權條款第 1 版，目錄詮釋資料更新為 2026-12-01，內容為排水基本屬性和權責起迄點，無法重建完整水道。雲林縣報告可核對雲林溪在斗六的經過範圍；本次未核到全市細河網或社口一帶的公開河川中線樣本及版次。河川區域、集水區、河道與現地水岸各有不同定義。[水利規劃分署基礎地圖包](https://www.wra.gov.tw/wrap/cp.aspx?n=33935) · [排水基本資料](https://data.gov.tw/dataset/167896) · [雲林縣河川資料](https://www.ylepb.gov.tw/df_ufiles/c/%E6%9C%9F%E6%9C%AB%E5%A0%B1%E5%91%8A-%E5%AE%9A%E7%A8%BF%E6%9C%AC.pdf#page=46) |
| **斗六都市計畫與街廓** | 可查雲林縣都計書圖，也有斗六分幅的圖資申請管道，申辦頁最後更新 2022-10-05。國土測繪中心圖資目錄列斗六（含大潭地區）1:1,000 地形圖，目錄日期 2026-01-13、測製期 113–114 年。計畫道路用地可用來核對路廓，仍需確認現況與核定學區用的基準；本次未取得可公開再發布的斗六街廓或都市計畫道路向量，亦未由該項圖資確認永昌東街的完整線形。[雲林縣都市計畫書圖](https://urbangis.yunlin.gov.tw/YLCITYGIS/InfoArea/PeopleView/FindPlanMapBook.aspx) · [都市計畫圖資申請](https://eservice.yunlin.gov.tw/ApplyCase/CaseInfo/187/201907053) · [國土測繪中心圖層目錄](https://maps.nlsc.gov.tw/pro/get_map_message.jsp) |

TGOS 或國土測繪圖資服務雲的底圖圖磚可顯示道路、水系及地標。一般 WMS 或 WMTS 提供地圖影像，畫面中看到街道只足以輔助目視核對。能做裁切、距離或路段連通分析的輸入，應取自獨立供應的 SHP 或獲授權的 WFS 圖徵。圖磚服務的存取權與離線保存、公開再散布原始或衍生圖資的權利須各依所用服務與圖層確認。[TGOS Web 主題圖磚](https://api.tgos.tw/TGOS_MAP_API/docs/site/web/ThemeTile) · [國土測繪圖資服務雲介接說明](https://maps.nlsc.gov.tw/S09SOA/pro/intro.jsp) · [國土測繪中心成果供應](https://www.nlsc.gov.tw/cp.aspx?n=10731)

## 對本專案的整合方式

1. **線上目視交叉比對。** 先以 TGOS Lite 底圖或國土測繪中心公開的底圖與影像套疊，抽查道路、河川和門牌相對位置。現行 `src/tgos-frame.html` 以 EPSG:3826 初始化並回報圖面範圍和點選座標，`src/tgos-bridge.js` 會在元件準備好時啟用 iframe。元件是否 ready 與街道圖磚是否已畫出需分開驗收。若只有 ready，現行實作等候圖磚訊號逾時只更新提示，iframe 仍接手操作。線上驗收應確認圖磚可見、拖曳和縮放後至少三個分散的已知地標仍對齊，視窗改變大小後與離線切換都可正常點選。現有測試容許離線，本次未實機驗證線上底圖。
2. **先查門牌例外。** 從 987 個界外位置、52 個同座標異里鄰及 6 個未繪出色塊的鄰選樣本，依完整門牌連結縣府來源與 TGOS 比對結果。這些類別有重疊，覆核清單應保留每筆門牌與原始登記。先核對新版門牌、里界及戶政對照表，再評估 TGOS 能將多少例外縮小為座標或資料版本疑義。新回傳點位應先保留為候選值，確認來源精度和生效日期後再納入推估。[既有資料稽核與抽查範圍](government-data-audit.md)
3. **取得向量後在建置前做小範圍比較。** 先核對資料來源、圖幅、版本、CRS 與再利用權利，在 EPSG:3826 的公尺平面上驗證幾何、補查短缺路段，再以現行 50 公尺泰森推估作基線。只有確認應作為障礙的路段、河段或街廓才按里試作切分，亦可將這些幾何用作候選邊界供人工覆核。比較跨障礙色塊、無資料區、同址異鄰與界外點，並保留一批門牌做獨立驗證。資料過疏或障礙不連續的地方繼續標示不確定，不強制把每個街廓分配一個鄰。若發布權利許可，才把版本固定的預處理產物放入單檔地圖；終端使用者的地址查詢可繼續離線運作。
4. **社口里第 12 鄰單獨驗收。** 既有快照中社口里永昌東街有 104 筆門牌與 104 個座標，登記屬第 10、11、15 鄰。第 12 鄰有 129 筆、128 個座標，門牌街路是六合街 21 筆、鎮南路 108 筆。官方商工登記也能核到永昌東街地址，這只能核對路名在地存在。先從有權取得的線或道路面確認路名、延伸端點、路口和巷弄，疊圖提出道路兩側候選及臨界例外。雙線化道路、路口、近道路點、道路端點外側和點位偏移應個別核查。教育處確認逐門牌對照或可運算的核定分界前，國小保留兩側規則與待核對提示，國中依公告顯示雲林國中。[商工登記的永昌東街地址](https://findbiz.nat.gov.tw/fts/factory/39/07310009095510) · [115 學年度教育處公告](https://education.ylc.edu.tw/News_Content.aspx?n=1334&s=355382) · [斗六戶政公告及修正版](https://douliouhousehold.yunlin.gov.tw/News_Content.aspx?n=18155&s=576506)
