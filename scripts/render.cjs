const fs=require('node:fs'),read=n=>fs.readFileSync('src/'+n,'utf8');
const bridge=read('tgos-bridge.js');
const app=read('city-app.js').replace('__BRIDGE__',()=>bridge).replace('__SCHOOLS__',()=>read('city-schools.js'));
const data=fs.readFileSync('.build/city-data.json','utf8'),d=JSON.parse(data);
const unpainted=d.groups.flatMap(g=>g.neis.filter(n=>!g.labels[n]).map(n=>g.name+n+'鄰')).join('、');
const head=read('head.html');
const frame=read('tgos-frame.html');let html=head+'<body><header><small>雲林縣 ・ 115 學年度</small><h1>斗六市里鄰地圖</h1></header><main><div class="layout"><aside>'+
'<label for="village">里</label><select id="village"><option value="">斗六市全圖（40 里）</option></select><label for="nei">鄰</label><select id="nei"></select>'+
'<label for="query">門牌搜尋</label><input type="search" id="query" placeholder="例如：文化里大同路470號"><label for="school">國小學區</label><select id="school"><option value="">所有學區</option></select><label for="audit">核對項目</label><select id="audit"><option value="">全部門牌</option><option value="1">登記里界外</option><option value="2">同座標登記不同里鄰</option><option value="4">最近門牌的鄰別不同</option><option value="8">最近點等距且鄰別不同</option></select><div id="total" role="status"></div><div id="places"></div><div id="detail" aria-live="polite"></div></aside>'+
'<section class="mapbox"><div class="bar"><button id="up" aria-label="放大">＋</button><button id="down" aria-label="縮小">−</button><button id="home">全市</button><button id="fit">顯示篩選範圍</button><label><input type="checkbox" id="use" checked>TGOS 底圖</label><label><input type="checkbox" id="area" checked>推估鄰界</label><label><input type="checkbox" id="dots" checked>門牌</label></div><div id="stage" class="stage"><canvas id="canvas" aria-label="斗六市官方里界與推估鄰界"></canvas><span class="north">↑ 北</span></div><p id="status">連線至 TGOS…</p><div class="legend">實線為官方里界 · 色塊為 50 公尺內推估鄰別 · 空白為未推估<br>全圖點選里可放大查看門牌。紅圈為界外點，紫框為同址異鄰，藍框為最近鄰核對點。</div></section></div>'+
'<details><summary>資料、推估方式與查核結果</summary><p>門牌使用雲林縣民政處 115/09/01 的 XLSX 分檔，取鄉鎮市區代碼 1000901。官方里界取自國土測繪中心 VILLAGE_NLSC_1151126，依斗六市代碼 10009010 選取。原始門牌坐標以 TWD97 / TM2 121 解讀；直線距離以公尺計。村里界原圖以 TWD97 經緯度供應。</p>'+
'<p>56,579 筆門牌共 45,797 個不同位置。以相同座標合併樓層後，逐里建立半徑 50 公尺的泰森多邊形，裁切至該里官方界線。同鄰同色，異鄰交界畫線。987 個位置有門牌在其登記里界外，52 個位置有跨里或跨鄰記錄，兩類可重疊。共 44,769 個位置用於上色。原檔有 1 筆里名為「崙?里」，坐標落在崙峯里內，依該里歸組。</p>'+
'<p>835 組里鄰有門牌紀錄，其中 829 組有可上色的位置。其餘 6 組為 '+unpainted+'。圖上保留這些門牌。逐點核對時，在同一登記里內找最近的其他位置，排除同址異鄰歧義；可用核對選單查看不一致及等距案例。門牌資料與色塊可離線使用。</p>'+
'<p>學區依 115 學年度 1 月 19 日修正表，顯示一般戶籍學區及自由學區；社口里第 12 鄰另須核對永昌東街南北側。實際入學及總量管制以教育處與學校公告為準。</p>'+
'<p><a href="https://opendata.yunlin.gov.tw/OpenDataContent.aspx?n=8350&amp;s=1788">縣府門牌</a> · <a href="https://data.gov.tw/dataset/7438">國土測繪中心村里界圖</a> · <a href="https://education.ylc.edu.tw/News_Content.aspx?n=1334&amp;s=355382">縣府學區公告</a> · <a href="https://api.tgos.tw/TGOS_MAP_API/docs/site/web/LiteIntro">TGOS 推廣版</a></p></details></main>'+
'<script type="application/json" id="dataset">'+data.replace(/</g,'\\u003c')+'</script><script id="frame-source" type="text/plain">'+Buffer.from(frame).toString('base64')+'</script><script>'+app+'</script></body></html>';
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/Douliu-TGOS-Map.html',html);console.log('unpainted',unpainted,'HTML bytes',Buffer.byteLength(html));

