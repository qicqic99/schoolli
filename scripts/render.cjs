const fs=require('node:fs'),read=n=>fs.readFileSync('src/'+n,'utf8');
const schoolSites=require('./school-sites.cjs');
const bridge=read('tgos-bridge.js');
const app=read('city-app.js').replace('__BRIDGE__',()=>bridge).replace('__SCHOOLS__',()=>read('city-schools.js'));
const data=fs.readFileSync('.build/city-data.json','utf8'),d=JSON.parse(data);
const unpainted=d.groups.flatMap(g=>g.neis.filter(n=>!g.labels[n]).map(n=>g.name+n+'鄰')).join('、');
const schools=schoolSites();
const {buildLegacyDistricts}=require('./district-rules/legacy.cjs');
const districts=buildLegacyDistricts(d,'data/regions/10009010/input.json.gz','data/district-rules/yunlin-115/rules.json');
const pending=Object.entries(districts).flatMap(([key,pair])=>pair.filter(x=>x.kind==='pending').map(x=>key.replace('/', '第 ' )+' 鄰另須核對'+x.conditionLabel)).join('；');
const outside=schools.schools.filter(s=>!s.site).map(s=>s.name+'（'+s.outside+'）').join('、');
const json=value=>JSON.stringify(value).replace(/</g,'\\u003c');
const body=read('body.html').replace('{{UNPAINTED}}',()=>unpainted).replace('{{OUTSIDE}}',()=>outside).replace('{{PENDING}}',()=>pending);
const frame=read('tgos-frame.html');
const html=read('head.html')+body+
'<script type="application/json" id="dataset">'+data.replace(/</g,'\\u003c')+'</script>'+
'<script type="application/json" id="schools-data">'+json(schools)+'</script>'+
'<script type="application/json" id="district-data">'+json(districts)+'</script>'+
'<script id="frame-source" type="text/plain">'+Buffer.from(frame).toString('base64')+'</script><script>'+app+'</script></body></html>';
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/Douliu-TGOS-Map.html',html);
console.log('unpainted',unpainted,'schools mapped',schools.schools.filter(s=>s.site).length+'/'+schools.schools.length,'HTML bytes',Buffer.byteLength(html));
