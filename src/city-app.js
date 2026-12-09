'use strict';
const $=id=>document.getElementById(id),data=JSON.parse($('dataset').textContent),gs=data.groups,cv=$('canvas'),ctx=cv.getContext('2d'),stage=$('stage');
const schoolData=JSON.parse($('schools-data').textContent);
__SCHOOLS__
const palette=['#cf715f','#39a49b','#a392da','#d9b157','#6c9eca','#bd86ab','#95b361','#689d82','#d09461','#929ac5','#b89b62','#77b6cf','#cd778c','#8b9f61','#b18bbb','#63a899','#df9978','#819dc2','#b1b65f','#bd8c77','#a59bce'];
const color=n=>palette[(n*13)%palette.length];
const SCHOOL_COLORS={'公誠國小':'#3f9a63','鎮東國小':'#3a7fbf','斗六國小':'#9467c2','雲林國小':'#d45d7c','鎮西國小':'#e0843f','鎮南國小':'#24a196','保長國小':'#b9a12f','久安國小':'#7c72d6','溝壩國小':'#b5724e','重光國小':'#e38fb0','林頭國小':'#86b043','溪洲國小':'#4fb0d8','石榴國小':'#c99343','梅林國小':'#b35fa5',
'斗六國中':'#3a7fbf','雲林國中':'#e0843f','石榴國中':'#3f9a63','東和國中':'#9467c2','林內國中':'#b9a12f'};
const LEVEL=['國小','國中'],KIND={single:'一般',free:'自由學區',pending:'待核對'},KIND_ORDER={single:0,free:1,pending:2};
const AUDITS=[[1,'登記里界外','門牌座標落在其登記里的官方界線外','out'],[2,'同座標登記不同里鄰','同一座標有多個里或鄰的登記，不用於上色','dup'],[4,'最近門牌的鄰別不同','同里內最近的其他位置登記為不同鄰','near'],[8,'最近點等距且鄰別不同','有多個等距最近點，鄰別不一致','near']];
const f=n=>n.toLocaleString('zh-TW'), norm=s=>s.normalize('NFKC').replace(/\s/g,'').replace(/^(雲林縣)?(斗六市)?/,'').replace(/-/g,'之').replace('路ㄧ段','路一段');
const collator=new Intl.Collator('zh-Hant-TW');
const el=(tag,props={},...kids)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='class')e.className=v;else if(k==='text')e.textContent=v;else if(k==='style')e.style.cssText=v;else if(k.startsWith('on'))e[k]=v;else if(v!==null&&v!==undefined&&v!==false)e.setAttribute(k,v===true?'':v)}for(const kid of kids.flat())if(kid!==null&&kid!==undefined&&kid!==false)e.append(kid);return e};
const SVG='http://www.w3.org/2000/svg';
const icon=d=>{const s=document.createElementNS(SVG,'svg'),p=document.createElementNS(SVG,'path');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('aria-hidden','true');p.setAttribute('d',d);s.append(p);return s};
const X_ICON='m4 4 8 8M12 4l-8 8';
const fill=(node,...kids)=>node.replaceChildren(...kids.flat().filter(k=>k!==null&&k!==undefined&&k!==false));
const opt=(s,t,v)=>s.add(new Option(t,v));gs.forEach((g,i)=>opt($('village'),g.name,i));

// 學校登錄：名錄校址、學區內的里鄰、門牌筆數
const schoolsByName=new Map;
for(const s of schoolData.schools)schoolsByName.set(s.name,{...s,lvl:s.level==='junior'?1:0,color:SCHOOL_COLORS[s.name],cover:[],villages:new Set,records:0,neiCount:0});
const cache=new Map, rows=[], conflictsAt=new Map, recordCount=new Map;
gs.forEach((g,gi)=>{const labels=new Map,district=new Map;
  for(const n of g.neis){const pair=schools(g.name,n),dd=pair.map(districtOf);labels.set(n,pair);district.set(n,dd);
    for(const [lvl,d] of dd.entries())for(const name of d.schools){const s=schoolsByName.get(name);if(!s||s.lvl!==lvl)throw new Error('學區規則中的學校缺少名錄資料：'+name);s.cover.push({gi,n,kind:d.kind,d});s.villages.add(gi);s.neiCount++}}
  g.school=labels;g.district=district;
  g.sites.forEach((s,si)=>{if(s[3]&2){const key=s[0]+','+s[1];if(!conflictsAt.has(key))conflictsAt.set(key,[]);conflictsAt.get(key).push(g.name+'第 '+s[2]+' 鄰')}
    for(const a of s[4]){rows.push({gi,si,a,k:norm(g.name+a),n:s[2]});const key=gi+'/'+s[2];recordCount.set(key,(recordCount.get(key)||0)+1)}})});
for(const s of schoolsByName.values())for(const c of s.cover)s.records+=recordCount.get(c.gi+'/'+c.n)||0;
const schoolOrder=[...schoolsByName.values()].sort((a,b)=>a.lvl-b.lvl||collator.compare(a.name,b.name));
for(const [lvl,label] of LEVEL.entries()){const group=el('optgroup',{label});for(const s of schoolOrder)if(s.lvl===lvl)group.append(new Option(s.name,s.name));$('ledgerSchool').append(group)}

function ranges(list){const out=[];const a=[...list].sort((x,y)=>x-y);for(let i=0;i<a.length;i++){let j=i;while(j+1<a.length&&a[j+1]===a[j]+1)j++;out.push(j>i?a[i]+'–'+a[j]:String(a[i]));i=j}return out.join('、')}
function swatch(names,lvl){const colors=names.map(n=>SCHOOL_COLORS[n]||'#9aa39a');const span=el('span',{class:'swatch'+(lvl?' junior':''),'aria-hidden':'true'});
  span.style.background=colors.length===1?colors[0]:'repeating-linear-gradient(135deg,'+colors.map((c,i)=>c+' '+i*4+'px '+(i+1)*4+'px').join(',')+')';return span}
function kindTag(kind){return kind==='single'?null:el('span',{class:'tag '+kind,text:KIND[kind]})}

// 繪圖路徑快取
function paths(g){if(cache.has(g))return cache.get(g);const polys=new Map,lines=new Map,outline=new Path2D;outline.moveTo(...g.ring[0]);for(const p of g.ring.slice(1))outline.lineTo(...p);outline.closePath();
for(const [i,d] of g.cells){const [x,y,n]=g.sites[i];if(!polys.has(n))polys.set(n,new Path2D);const path=polys.get(n);path.moveTo(x+d[0]/100,y+d[1]/100);for(let j=2;j<d.length;j+=2)path.lineTo(x+d[j]/100,y+d[j+1]/100);path.closePath()}
for(const [a,b,x,y,X,Y] of g.edges){const key=Math.min(a,b)+','+Math.max(a,b);if(!lines.has(key))lines.set(key,new Path2D);const p=lines.get(key);p.moveTo(x,y);p.lineTo(X,Y)}
const obj={polys,lines,outline};cache.set(g,obj);return obj}

let spot=null,w=1,h=1,dpr=1,bounds=[191000,2630000,216000,2609000],indices=[],visible=new Map,matchingRowsAt=new Map,sel=null,drawId=0,drag=null,frame=null,online=false,tiles=false,timer,levelTimer;
const state={tab:'school',school:null,audit:0,color:'primary',focus:null,ledgerLevel:0};
const canvas=cv;const send=(type,rest={})=>frame?.contentWindow?.postMessage({channel:'wenhua-map',type,...rest},'*');
const gv=()=>$('village').value;
const current=()=>state.school?schoolsByName.get(state.school):null;
const inDistrict=(S,gi,n)=>gs[gi].district.get(n)[S.lvl].schools.includes(S.name);
function extent(boxes){return [Math.min(...boxes.map(b=>b[0])),Math.max(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.min(...boxes.map(b=>b[3]))]}
// 縮放時讓出地圖上的條件標籤與縮放鈕，避免校址或里名被蓋住
function insets(){const s=stage.getBoundingClientRect(),nav=document.querySelector('.nav').getBoundingClientRect(),scope=document.querySelector('.scope').getBoundingClientRect();const pad={l:10,t:Math.max(10,scope.bottom-s.top+6),r:10,b:10};
  if(nav.height>nav.width)pad.l=nav.right-s.left+8;else pad.b=s.bottom-nav.top+8;return pad}
function fitBounds(b,inset=true){const p=inset?insets():{l:0,t:0,r:0,b:0},iw=Math.max(80,w-p.l-p.r),ih=Math.max(80,h-p.t-p.b),x=(b[0]+b[2])/2,y=(b[1]+b[3])/2,k=Math.max((b[2]-b[0])/iw,(b[1]-b[3])/ih,.09);
  const left=x-(p.l+iw/2)*k,top=y+(p.t+ih/2)*k;bounds=[left,top,left+w*k,top-h*k];if(online)send('fit',{bounds});draw()}
function filtered(){return state.audit||$('query').value||$('nei').value||state.school}
// 門牌點：放大到街區，或篩選後位置不多時才畫，避免全市尺度蓋住學區顏色
const detailShown=k=>k<4||(!!filtered()&&matchingRowsAt.size<=3000);
function siteBox(pairs){let box=[Infinity,-Infinity,-Infinity,Infinity];for(const [gi,si] of pairs){const [x,y]=gs[gi].sites[si];box=[Math.min(x,box[0]),Math.max(y,box[1]),Math.max(x,box[2]),Math.min(y,box[3])]}return box}
const MIN_VIEW=420; // 單一位置至少顯示約 420 公尺，保留周邊里界與路網
function fitBox(box){const pad=Math.max(45,(box[2]-box[0])*.04);let [l,t,r,b]=[box[0]-pad,box[1]+pad,box[2]+pad,box[3]-pad];const cx=(l+r)/2,cy=(t+b)/2,half=MIN_VIEW/2;if(r-l<MIN_VIEW){l=cx-half;r=cx+half}if(t-b<MIN_VIEW){t=cy+half;b=cy-half}fitBounds([l,t,r,b])}
function fit(){let box;if(!filtered()){const v=gv();box=v===''?extent(gs.map(g=>g.box)):gs[+v].box}else if(visible.size){const pairs=[];for(const [gi,m] of visible)for(const si of m.sites)pairs.push([gi,si]);box=siteBox(pairs)}else{draw();return}fitBox(box)}
function zoom(step){if(online)return send('zoom',{step});const [l,t,r,b]=bounds,x=(l+r)/2,y=(t+b)/2,k=Math.max(.08,Math.min(160,(r-l)/w*2**(-step)));fitBounds([x-w*k/2,y+h*k/2,x+w*k/2,y-h*k/2],false)}
const px=p=>[(p[0]-bounds[0])*w/(bounds[2]-bounds[0]),(bounds[1]-p[1])*h/(bounds[1]-bounds[3])];
function draw(){if(drawId)return;drawId=requestAnimationFrame(()=>{drawId=0;paint()})}

// 自由學區與待核對以斜紋表示，斜紋固定在螢幕像素上
const patterns=new Map;let frameNo=0;
function stripes(colors){const key=colors.join('|');let p=patterns.get(key);if(!p){const s=Math.round(4*dpr),T=s*colors.length,c=document.createElement('canvas');c.width=c.height=T;const x=c.getContext('2d');
  for(let i=-colors.length;i<colors.length*2;i++){x.fillStyle=colors[((i%colors.length)+colors.length)%colors.length];x.beginPath();x.moveTo(i*s,0);x.lineTo((i+1)*s,0);x.lineTo((i+1)*s-T,T);x.lineTo(i*s-T,T);x.closePath();x.fill()}
  p={pattern:ctx.createPattern(c,'repeat'),frame:-1};patterns.set(key,p)}
  if(p.frame!==frameNo){p.pattern.setTransform(ctx.getTransform().inverse());p.frame=frameNo}return p.pattern}
function fillFor(g,n,lvl){const d=g.district.get(n)[lvl];const colors=d.schools.map(s=>SCHOOL_COLORS[s]);if(d.kind==='single')return colors[0];if(d.kind==='pending')colors.push('#a3aca2');return stripes(colors)}
// 推估界線：白色襯底加虛線，與官方里界的實線區隔
function dashed(list,k,color){if(!list.length)return;ctx.lineCap='round';ctx.lineWidth=k*5;ctx.strokeStyle='rgba(255,255,255,.8)';for(const p of list)ctx.stroke(p);ctx.setLineDash([k*7,k*4.5]);ctx.lineWidth=k*2.2;ctx.strokeStyle=color;for(const p of list)ctx.stroke(p);ctx.setLineDash([]);ctx.lineCap='butt'}
function boundary(lines,inside){const out=[];for(const [key,p] of lines){const [a,b]=key.split(',').map(Number);if(inside(a)!==inside(b))out.push(p)}return out}

function paint(){const [l,t,r,b]=bounds,k=(r-l)/w,ky=(t-b)/h;frameNo++;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);
const S=current(),mode=state.color,lvl=mode==='junior'?1:0,area=$('area').checked,v=gv(),anyFilter=!!filtered()||v!=='';
const world=[dpr/k,0,0,-dpr/ky,-l*dpr/k,t*dpr/ky];
let labels=[];
for(let gi=0;gi<gs.length;gi++){const g=gs[gi],box=g.box,m=visible.get(gi);if(box[0]>r||box[2]<l||box[3]>t||box[1]<b)continue;
const {polys,lines,outline}=paths(g);ctx.setTransform(...world);ctx.save();ctx.clip(outline);
if(area){
  for(const [n,p] of polys){const on=m&&m.neis.has(n);
    if(!on){if(anyFilter){ctx.globalAlpha=.14;ctx.fillStyle='#7d8a7f';ctx.fill(p)}continue}
    ctx.globalAlpha=mode==='nei'?.59:S?.74:.6;ctx.fillStyle=mode==='nei'?color(n):fillFor(g,n,lvl);ctx.fill(p)}
  ctx.globalAlpha=1;
  if(k<7&&m){ctx.lineWidth=k*.9;ctx.strokeStyle='#504b43';ctx.globalAlpha=.8;
    for(const [key,p] of lines){const [a,c]=key.split(',').map(Number);if(!m.neis.has(a)&&!m.neis.has(c))continue;if(mode!=='nei'&&g.school.get(a)[lvl]===g.school.get(c)[lvl])continue;ctx.stroke(p)}
    ctx.globalAlpha=1}
  if(S&&k<12)dashed(boundary(lines,n=>inDistrict(S,gi,n)),k,'#172b24');
  const F=state.focus;if(F&&F.gi===gi){ctx.fillStyle='rgba(23,43,36,.34)';for(const n of F.neis)if(polys.has(n))ctx.fill(polys.get(n));dashed(boundary(lines,n=>F.neis.has(n)),k,'#0f1f19')}
}
ctx.restore();ctx.lineWidth=k*(m?1.4:.8);ctx.strokeStyle=m?'#40584b':'#aab6a8';ctx.stroke(outline);
if(m){if(v===''&&(k>4||mode!=='nei')){const vls=Object.values(g.labels);const p=vls[Math.floor(vls.length/2)];if(p)labels.push([p,g.name])}else if(area){for(const n of m.neis)if(g.labels[n])labels.push([g.labels[n],n+'鄰'])}}}
ctx.setTransform(dpr,0,0,dpr,0,0);
const detail=detailShown(k),dots=$('dots').checked,marks=$('marks').checked&&(state.audit||k<2);
const dotR=k<1?3:k<2.5?1.7:1.25;ctx.fillStyle='rgba(43,70,60,.82)';
for(const [gi,m] of visible){const g=gs[gi];if(!detail)continue;for(const si of m.sites){const s=g.sites[si],[x,y]=px(s);if(x< -7||y< -7||x>w+7||y>h+7)continue;
if(dots){ctx.beginPath();ctx.arc(x,y,dotR,0,Math.PI*2);ctx.fill()}
if(s[3]&&marks){ctx.beginPath();ctx.lineWidth=1.8;ctx.strokeStyle=s[3]&2?'#7c388d':s[3]&1?'#b62758':'#21639e';if(s[3]&1)ctx.arc(x,y,5,0,Math.PI*2);else ctx.rect(x-4,y-4,8,8);ctx.stroke()}}}
ctx.textAlign='center';ctx.font='600 12px system-ui,sans-serif';const placed=[];for(const [p,text] of labels){const [x,y]=px(p),half=ctx.measureText(text).width/2+3;if(x<0||y<0||x>w||y>h||placed.some(([u,q,a])=>Math.abs(x-u)<half+a&&Math.abs(y-q)<15))continue;placed.push([x,y,half]);ctx.strokeStyle='white';ctx.lineWidth=3.3;ctx.strokeText(text,x,y);ctx.fillStyle='#243f33';ctx.fillText(text,x,y)}
if(sel){const s=gs[sel.gi].sites[sel.si],[x,y]=px(s);if(s[5]!==null){const [X,Y]=px(gs[sel.gi].sites[s[5]]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.setLineDash([3,3]);ctx.strokeStyle='#174a78';ctx.stroke();ctx.setLineDash([])}spotMark(x,y,sel.a)}else if(spot){const [x,y]=px(spot.site);spotMark(x,y,spot.label)}
drawPins(k,S)}
function pill(x,y,text){ctx.font='700 13px system-ui,sans-serif';const bw=ctx.measureText(text).width+16,bh=24,bx=x-bw/2,by=y-bh-8;ctx.beginPath();ctx.roundRect(bx,by,bw,bh,6);ctx.moveTo(x-5,by+bh);ctx.lineTo(x,by+bh+6);ctx.lineTo(x+5,by+bh);ctx.fillStyle='#172b24';ctx.fill();ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,x,by+bh/2+.5);ctx.textBaseline='alphabetic'}
function spotMark(x,y,text){ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI);ctx.lineWidth=5;ctx.strokeStyle='rgba(255,255,255,.9)';ctx.stroke();ctx.lineWidth=2.5;ctx.strokeStyle='#172b24';ctx.stroke();pill(x,y-10,text)}

function pinList(S){const lvl=state.color==='nei'?null:state.color==='junior'?1:0;return schoolOrder.filter(s=>s.site&&(s===S||($('pins').checked&&(lvl===null||s.lvl===lvl))))}
function drawPins(k,S){const list=pinList(S).sort((a,b)=>(a===S)-(b===S));let pill=null;
if(S&&S.site){const [x,y]=px([S.site.x,S.site.y]);ctx.font='700 14px system-ui,sans-serif';const bw=ctx.measureText(S.name).width+18;pill=[x-bw/2-4,y-60,x+bw/2+4,y+14]}
for(const s of list){const [x,y]=px([s.site.x,s.site.y]);if(x<-40||y<-40||x>w+40||y>h+40)continue;const big=s===S,r=big?9:5.5;
  ctx.beginPath();if(s.lvl)ctx.roundRect(x-r,y-r,r*2,r*2,big?3:2);else ctx.arc(x,y,r,0,Math.PI*2);
  ctx.fillStyle=big?s.color:'#fff';ctx.fill();ctx.lineWidth=big?3:2.6;ctx.strokeStyle=big?'#fff':s.color;ctx.stroke();
  if(big){ctx.beginPath();if(s.lvl)ctx.roundRect(x-r-2.5,y-r-2.5,r*2+5,r*2+5,4);else ctx.arc(x,y,r+2.5,0,Math.PI*2);ctx.lineWidth=1.6;ctx.strokeStyle='#172b24';ctx.stroke();
    ctx.font='700 14px system-ui,sans-serif';const tw=ctx.measureText(s.name).width,bw=tw+18,bh=26,bx=x-bw/2,by=y-r-14-bh;
    ctx.beginPath();ctx.roundRect(bx,by,bw,bh,6);ctx.moveTo(x-6,by+bh);ctx.lineTo(x,by+bh+7);ctx.lineTo(x+6,by+bh);ctx.fillStyle='#172b24';ctx.fill();
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(s.name,x,by+bh/2+.5);ctx.textBaseline='alphabetic'}
  else if(k<9&&!(pill&&x+30>pill[0]&&x-30<pill[2]&&y+r+16>pill[1]&&y<pill[3])){ctx.font='600 12px system-ui,sans-serif';ctx.textAlign='center';ctx.strokeStyle='#fff';ctx.lineWidth=3.3;ctx.strokeText(s.name,x,y+r+14);ctx.fillStyle='#243f33';ctx.fillText(s.name,x,y+r+14)}}}

function siteKey([x,y]){return x+','+y}
function refresh(){
const q=norm($('query').value),v=gv(),n=$('nei').value,a=state.audit,S=current();
indices=[];visible=new Map;matchingRowsAt=new Map;sel=null;spot=null;state.focus=null;
for(const row of rows){
  if((v!==''&&row.gi!==+v)||(n&&row.n!==+n)||(q&&!row.k.includes(q)))continue;
  if(S&&!inDistrict(S,row.gi,row.n))continue;
  const site=gs[row.gi].sites[row.si];
  if(a&&!(site[3]&a))continue;
  indices.push(row);
  if(!visible.has(row.gi))visible.set(row.gi,{sites:new Set,neis:new Set});
  const village=visible.get(row.gi);village.sites.add(row.si);village.neis.add(row.n);
  const key=siteKey(site);if(!matchingRowsAt.has(key))matchingRowsAt.set(key,[]);matchingRowsAt.get(key).push(row);
}
$('total').textContent=f(indices.length)+' 筆門牌 · '+f(matchingRowsAt.size)+' 個位置';
$('count').textContent=indices.length?(indices.length>60?'符合條件的門牌，先列 60 筆':'符合條件的門牌'):'沒有符合條件的門牌。可移除地圖左上角的條件再試。';
$('places').replaceChildren(...indices.slice(0,60).map(row=>el('button',{type:'button',text:gs[row.gi].name+' '+row.a+' · '+row.n+'鄰',onclick:()=>choose(row,true)})));
$('panel').toggleAttribute('data-nei',!!n);
stage.classList.toggle('dim',!!S);
closeInspector(false);renderScope();renderSchoolPane();renderAreaTable();renderLedger();renderLegend();fit()}

// 條件標籤：所有分頁共用的篩選狀態
function renderScope(){const S=current(),v=gv(),n=$('nei').value,q=$('query').value.trim(),chips=[];
  const chip=(text,clear)=>el('button',{type:'button','aria-label':'移除條件：'+text,onclick:clear},text,icon(X_ICON));
  if(S)chips.push(chip(S.name+'學區',()=>selectSchool(null)));
  if(v!=='')chips.push(chip(gs[+v].name,()=>setVillage('')));
  if(n)chips.push(chip('第 '+n+' 鄰',()=>{$('nei').value='';refresh()}));
  if(q)chips.push(chip('門牌含「'+q+'」',()=>{$('query').value='';refresh()}));
  if(state.audit)chips.push(chip(AUDITS.find(x=>x[0]===state.audit)[1],()=>setAudit(0)));
  $('scope').replaceChildren(...(chips.length?chips:[el('span',{class:'city',text:'斗六市全市'})]))}

// 學校分頁
function schoolButton(s){return el('button',{type:'button','aria-pressed':String(s.name===state.school),onclick:()=>selectSchool(s.name===state.school?null:s.name)},swatch([s.name],s.lvl),el('span',{text:s.name}),el('small',{text:s.site?s.villages.size+' 里 · '+s.neiCount+' 鄰':'市外 · '+s.neiCount+' 鄰'}))}
function renderSchoolPane(){const S=current(),q=$('schoolQuery').value.trim();
  const card=$('schoolCard'),list=$('schoolList'),cov=$('coverage');
  const matches=schoolOrder.filter(s=>!q||s.name.includes(q));
  list.replaceChildren();
  {for(const [lvl,label] of LEVEL.entries()){const group=matches.filter(s=>s.lvl===lvl);if(!group.length)continue;list.append(el('h3',{},el('span',{text:label}),el('span',{text:group.length+' 所'})),...group.map(schoolButton))}
    if(!matches.length)list.append(el('p',{class:'empty',text:'找不到「'+q+'」。斗六市學區涉及 14 所國小、5 所國中。'}))}
  list.hidden=!!S&&!q;
  if(!S){card.hidden=true;cov.hidden=true;return}
  card.hidden=false;card.style.setProperty('--c',S.color);
  const counts={single:0,free:0,pending:0};for(const c of S.cover)counts[c.kind]++;
  const split=el('p',{class:'split'});for(const kind of ['free','pending'])if(counts[kind])split.append(el('span',{class:'tag '+kind,text:KIND[kind]+' '+counts[kind]+' 鄰'}));
  const siteLine=S.site?'門牌登記：'+S.site.village+'第 '+S.site.nei+' 鄰':'校址位於'+S.outside+'，不在本圖範圍，地圖不標示';
  fill(card,
    el('div',{class:'head'},swatch([S.name],S.lvl),el('h2',{text:S.name}),el('span',{class:'tag',text:LEVEL[S.lvl]})),
    el('p',{class:'addr'},S.address.replace(/^\[\d+\]/,''),el('br'),siteLine),
    el('dl',{},el('dt',{text:'學區里數'}),el('dd',{text:f(S.villages.size)}),el('dt',{text:'學區鄰數'}),el('dd',{text:f(S.neiCount)}),el('dt',{text:'門牌筆數'}),el('dd',{text:f(S.records)})),
    split.childNodes.length?split:null,
    el('div',{class:'actions'},
      el('button',{type:'button',class:'quiet',onclick:()=>fit()},icon('M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10'),'縮放至學區'),
      el('button',{type:'button',class:'quiet',onclick:()=>$('ledger').scrollIntoView({behavior:'smooth',block:'start'})},icon('M2.5 3.5h11M2.5 8h11M2.5 12.5h11'),'看一覽表'),
      el('button',{type:'button',class:'quiet',onclick:()=>selectSchool(null)},icon(X_ICON),'取消選擇')));
  // 依里列出學區內的鄰，區分一般、自由學區與待核對
  const byVillage=new Map;for(const c of S.cover){if(!byVillage.has(c.gi))byVillage.set(c.gi,[]);byVillage.get(c.gi).push(c)}
  const villages=[...byVillage.keys()].sort((a,b)=>collator.compare(gs[a].name,gs[b].name));
  cov.hidden=false;
  cov.replaceChildren(el('h3',{},el('span',{text:'學區里鄰'}),el('small',{text:villages.length+' 里 · '+S.neiCount+' 鄰'})),...villages.map(gi=>{
    const list=byVillage.get(gi),groups=new Map;for(const c of list){const key=c.kind+'|'+c.d.schools.join('、');if(!groups.has(key))groups.set(key,{c,neis:[]});groups.get(key).neis.push(c.n)}
    const whole=list.length===gs[gi].neis.length&&groups.size===1&&list[0].kind==='single';
    const lines=[...groups.values()].sort((a,b)=>KIND_ORDER[a.c.kind]-KIND_ORDER[b.c.kind]).map(({c,neis})=>{const others=c.d.schools.filter(x=>x!==S.name);
      return el('div',{class:'line'},kindTag(c.kind),el('span',{text:(whole?'全里 ':'')+ranges(neis)+' 鄰'+(c.kind==='free'&&others.length?' · 與'+others.join('、')+'共用':c.kind==='pending'?' · 永昌東街南北側':'')}))});
    return el('button',{type:'button',onclick:()=>focusArea(gi,list.map(c=>c.n)),'aria-label':gs[gi].name+' '+list.length+' 鄰，在地圖定位'},el('div',{class:'row1'},el('span',{text:gs[gi].name}),el('small',{text:list.length+' 鄰'})),...lines)}))}
function selectSchool(name,{tab=true}={}){state.school=name;$('schoolQuery').value='';$('ledgerSchool').value=name||'';
  if(name){const S=schoolsByName.get(name);state.color=S.lvl?'junior':'primary';state.ledgerLevel=S.lvl;$('color-'+state.color).checked=true;$(S.lvl?'ledger-junior':'ledger-primary').checked=true;if(tab)setTab('school')}
  refresh()}

// 里鄰分頁
function renderAreaTable(){const v=gv(),box=$('areaTable');
  const pTxt=d=>d.kind==='pending'?'待核對（鎮西、鎮南）':d.schools.map(s=>s.replace(/國[小中]$/,'')).join('、')+(d.kind==='free'?'（自由）':'');
  if(v===''){box.replaceChildren(el('table',{},el('thead',{},el('tr',{},el('th',{text:'里'}),el('th',{class:'num',text:'鄰'}),el('th',{text:'國小學區'}),el('th',{class:'num',text:'門牌'}))),
    el('tbody',{},...gs.map((g,gi)=>{const set=new Set;for(const n of g.neis)set.add(pTxt(g.district.get(n)[0]));const total=g.neis.reduce((a,n)=>a+(recordCount.get(gi+'/'+n)||0),0);
      return el('tr',{},el('td',{},el('button',{type:'button',text:g.name,onclick:()=>setVillage(String(gi))})),el('td',{class:'num',text:g.neis.length}),el('td',{text:[...set].join('；')}),el('td',{class:'num',text:f(total)}))}))));return}
  const g=gs[+v],cur=$('nei').value;
  fill(box,el('table',{},el('thead',{},el('tr',{},el('th',{text:'鄰'}),el('th',{text:'國小'}),el('th',{text:'國中'}),el('th',{class:'num',text:'門牌'}))),
    el('tbody',{},...g.neis.map(n=>{const [p,j]=g.district.get(n);return el('tr',{'aria-current':String(String(n)===cur)},el('td',{},el('button',{type:'button',text:n+' 鄰',onclick:()=>{$('nei').value=String(n)===cur?'':String(n);refresh()}})),el('td',{text:pTxt(p)}),el('td',{text:pTxt(j)}),el('td',{class:'num'},g.labels[n]?f(recordCount.get(+v+'/'+n)||0):el('span',{class:'muted',text:f(recordCount.get(+v+'/'+n)||0)+'*'})))}))),
    g.neis.some(n=>!g.labels[n])?el('p',{class:'hint',text:'* 此鄰沒有可推估色塊的位置，地圖只顯示門牌點。'}):null)}
function setVillage(v){$('village').value=v;$('nei').replaceChildren(new Option(v===''?'先選里':'全部鄰',''));$('nei').disabled=v==='';if(v!=='')for(const n of gs[+v].neis)opt($('nei'),n+' 鄰',n);refresh()}

// 核對分頁
const auditCounts=new Map(AUDITS.map(([bit])=>[bit,new Set]));for(const g of gs)for(const s of g.sites)for(const [bit] of AUDITS)if(s[3]&bit)auditCounts.get(bit).add(siteKey(s));
{const field=$('audit');const keyColor={out:'#b62758',dup:'#7c388d',near:'#21639e'};
  const item=(value,title,desc,n,key)=>el('label',{},el('input',{type:'radio',name:'audit',value:String(value),checked:value===0,onchange:()=>setAudit(value)}),el('span',{},key?el('i',{class:'key',style:'border-color:'+keyColor[key]+(key==='out'?';border-radius:50%':'')}):null,title,el('small',{text:desc})),el('span',{class:'n',text:n}));
  field.append(item(0,'全部門牌','不限核對項目',f(data.stats.coords)+' 位置'),...AUDITS.map(([bit,title,desc,key])=>item(bit,title,desc,f(auditCounts.get(bit).size)+' 位置',key)));
  const unpainted=[];gs.forEach((g,gi)=>g.neis.forEach(n=>{if(!g.labels[n])unpainted.push([gi,n])}));
  const go=(gi,n)=>{setVillage(String(gi));$('nei').value=String(n);refresh()};
  const shekou=gs.findIndex(g=>g.name==='社口里');
  $('auditNotes').append(el('h3',{text:'道路條件待核對'}),el('p',{text:'社口里第 12 鄰：永昌東街北側為鎮西、鎮南自由學區，南側為鎮南國小。'}),el('div',{class:'list'},el('button',{type:'button',text:'查看社口里第 12 鄰',onclick:()=>go(shekou,12)})),
    el('h3',{text:'沒有推估色塊的鄰（'+unpainted.length+'）'}),el('p',{text:'這些鄰的門牌都在界外或同址異鄰，無法推估色塊；門牌仍保留在地圖上。'}),el('div',{class:'list'},...unpainted.map(([gi,n])=>el('button',{type:'button',text:gs[gi].name+' '+n+' 鄰',onclick:()=>go(gi,n)}))))}
function setAudit(value){state.audit=value;const r=document.querySelector('input[name=audit][value="'+value+'"]');if(r)r.checked=true;refresh()}

// 一覽表與 CSV
function ledgerRows(){const S=current(),v=gv(),L=state.ledgerLevel,groups=new Map;
  gs.forEach((g,gi)=>{if(v!==''&&gi!==+v)return;for(const n of g.neis){if(S&&!inDistrict(S,gi,n))continue;const d=g.district.get(n)[L],key=d.label+'|'+gi;if(!groups.has(key))groups.set(key,{d,gi,neis:[],records:0});const e=groups.get(key);e.neis.push(n);e.records+=recordCount.get(gi+'/'+n)||0}});
  return [...groups.values()].sort((a,b)=>{if(S&&S.lvl===L){const ka=KIND_ORDER[a.d.kind]-KIND_ORDER[b.d.kind];if(ka)return ka}return collator.compare(a.d.schools[0],b.d.schools[0])||KIND_ORDER[a.d.kind]-KIND_ORDER[b.d.kind]||a.d.schools.length-b.d.schools.length||collator.compare(a.d.label,b.d.label)||collator.compare(gs[a.gi].name,gs[b.gi].name)})}
function renderLedger(){const S=current(),v=gv(),L=state.ledgerLevel,list=ledgerRows();
  const neiTotal=list.reduce((a,r)=>a+r.neis.length,0),recTotal=list.reduce((a,r)=>a+r.records,0);
  const scope=S?(S.lvl===L?S.name+'學區':S.name+'學區內各鄰的'+LEVEL[L]+'學區'):'全市'+LEVEL[L]+'學區';
  $('ledgerSummary').replaceChildren(el('strong',{text:scope}),(v!==''?' · 限'+gs[+v].name:'')+' · '+list.length+' 列 · '+f(neiTotal)+' 鄰 · 門牌 '+f(recTotal)+' 筆');
  const body=$('ledgerTable').tBodies[0];
  if(!list.length){body.replaceChildren(el('tr',{class:'empty'},el('td',{colspan:'6',text:'目前條件下沒有里鄰。可移除地圖左上角的里或學校條件。'})));return}
  const one=!!S&&S.lvl===L;$('ledgerTable').classList.toggle('one-school',one);
  body.replaceChildren(...list.map(r=>{const name=gs[r.gi].name,txt=ranges(r.neis),others=one?r.d.schools.filter(x=>x!==S.name):[];
    const range=el('td',{class:'neis'},el('span',{text:(r.neis.length===gs[r.gi].neis.length?'全里 ':'')+txt}),one&&r.d.kind!=='single'?el('span',{class:'share'},kindTag(r.d.kind),r.d.kind==='pending'?' 永昌東街南北側':' 與'+others.join('、')+'共用'):null,el('small',{class:'sub',text:r.neis.length+' 鄰 · 門牌 '+f(r.records)+' 筆'}));
    const who=r.d.kind==='pending'?[swatch(r.d.schools,L),el('span',{text:'鎮西國小、鎮南國小'}),kindTag('pending')]:[swatch(r.d.schools,L),el('span',{text:r.d.schools.join('、')}),kindTag(r.d.kind)];
    return el('tr',{},el('td',{},el('div',{class:'who'},...who)),el('td',{text:name}),range,el('td',{class:'num',text:r.neis.length}),el('td',{class:'num',text:f(r.records)}),
      el('td',{},el('button',{type:'button',text:'定位','aria-label':'在地圖定位 '+name+' '+txt+' 鄰',onclick:()=>{focusArea(r.gi,r.neis);$('stage').scrollIntoView({behavior:'smooth',block:'center'})}})))}))}
function csvCell(v){v=String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
function downloadCSV(){const S=current(),v=gv(),out=[['里','鄰','國小學區','國小學區類型','國中學區','國中學區類型','門牌筆數','門牌位置數','推估色塊']];
  gs.forEach((g,gi)=>{if(v!==''&&gi!==+v)return;for(const n of g.neis){if(S&&!inDistrict(S,gi,n))continue;const [p,j]=g.district.get(n);const positions=g.sites.filter(s=>s[2]===n).length;
    out.push([g.name,n,p.label,KIND[p.kind],j.label,KIND[j.kind],recordCount.get(gi+'/'+n)||0,positions,g.labels[n]?'有':'無'])}});
  const text='\ufeff'+out.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
  const a=el('a',{href:URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})),download:'斗六市115學年度學區里鄰_'+(S?S.name:'全市')+(v!==''?'_'+gs[+v].name:'')+'.csv'});
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000)}
function focusArea(gi,neis){state.focus={gi,neis:new Set(neis)};const pairs=[];gs[gi].sites.forEach((s,si)=>{if(state.focus.neis.has(s[2])&&!(s[3]&1))pairs.push([gi,si])});
  fitBox(pairs.length?siteBox(pairs):gs[gi].box);
  showArea(gi,null,[...neis])}

// 圖例：學區著色時列出學校色票，可直接點選學校
function renderLegend(){const mode=state.color,box=$('legend'),S=current(),items=[];
  if(mode==='nei')items.push(el('span',{text:'色塊為 50 公尺內推估鄰別，同鄰同色，空白為未推估。'}));
  else{const lvl=mode==='junior'?1:0;items.push(el('div',{class:'keys',role:'group','aria-label':LEVEL[lvl]+'學區色票'},...schoolOrder.filter(s=>s.lvl===lvl).map(s=>el('button',{type:'button','aria-pressed':String(s===S),onclick:()=>selectSchool(s===S?null:s.name,{tab:false})},swatch([s.name],lvl),s.name))));
    items.push(el('span',{class:'sym'},el('i',{style:'background:repeating-linear-gradient(135deg,#3a7fbf 0 3px,#9467c2 3px 6px);border:0'}),'斜紋：自由學區或待核對'))}
  const sym=(cls,text)=>el('span',{class:'sym'},el('i',{class:cls}),text);
  items.push(sym('line','官方里界'),sym('dot','門牌點'),sym('pin','校址'),sym('out','登記里界外'),sym('dup','同址異鄰'),sym('near','最近鄰核對'));
  if(S)items.push(sym('edge','選定學區界線（推估）'));
  items.push(el('span',{text:'推估色塊非官方鄰界；放大後顯示門牌點與核對標記。'}));
  fill(box,items)}

// 選取資訊（地圖右上）
function openInspector(){$('inspector').hidden=false}
function closeInspector(redraw=true){$('inspector').hidden=true;$('detail').replaceChildren();spot=null;if(redraw){sel=null;state.focus=null;draw()}}
function schoolLinks(d){const wrap=el('span',{});d.schools.forEach((name,i)=>{if(i)wrap.append('、');wrap.append(el('button',{type:'button',class:'link',text:name,onclick:()=>selectSchool(name)}))});if(d.kind!=='single')wrap.append(' ',kindTag(d.kind));return wrap}
function showAddress(box,row){
  sel=row;spot=null;box.replaceChildren();openInspector();
  const g=gs[row.gi],s=g.sites[row.si];
  box.append(el('strong',{text:g.name+' '+row.a}));
  const add=str=>box.append(el('div',{text:str}));
  const [elementary,juniorHigh]=g.school.get(row.n);
  add('登記第 '+row.n+' 鄰');
  add('國小　'+elementary);
  add('國中　'+juniorHigh);
  add('登記里界'+(s[3]&1?'外':'內')+' · TWD97 '+s[0]+', '+s[1]);
  if(s[3]&2)add('同一座標的登記：'+conflictsAt.get(siteKey(s)).join('、')+'。此處未用於上色。');
  if(s[3]&4){const nn=g.sites[s[5]];add('最近門牌 '+nn[4][0]+'，登記第 '+nn[2]+' 鄰，相距 '+Math.hypot(s[0]-nn[0],s[1]-nn[1]).toFixed(1)+' 公尺。')}
  if(s[3]&8)add('有多個等距最近點，鄰別不同。');
  const [p,j]=g.district.get(row.n);
  box.append(el('div',{class:'acts'},...[...p.schools,...j.schools].map(name=>el('button',{type:'button',text:'看'+name+'學區',onclick:()=>selectSchool(name)}))));
}
function showCandidates(candidates,selected=null){
  sel=null;spot={site:gs[candidates[0].gi].sites[candidates[0].si],label:'同址 '+candidates.length+' 筆門牌'};openInspector();
  const box=$('detail'),address=el('div',{class:'addr-box'});
  const heading=el('strong',{text:'此位置有 '+f(candidates.length)+' 筆符合條件的門牌'}),list=el('div',{class:'address-candidates',role:'group','aria-label':'同點門牌候選'});
  const buttons=candidates.map(row=>{
    const g=gs[row.gi], [elementary,juniorHigh]=g.school.get(row.n);
    const button=el('button',{type:'button','aria-pressed':String(row===selected),text:'雲林縣斗六市'+g.name+row.a+'\n登記 '+g.name+'第 '+row.n+' 鄰\n國小　'+elementary+'\n國中　'+juniorHigh});
    button.onclick=()=>{buttons.forEach(candidate=>candidate.setAttribute('aria-pressed',String(candidate===button)));showAddress(address,row);draw()};
    return button;
  });
  list.append(...buttons);
  box.replaceChildren(heading,list,address);
  if(selected)showAddress(address,selected);
}
function showArea(gi,n,neis){const box=$('detail');sel=null;spot=null;openInspector();
  if(gi<0){box.replaceChildren(el('strong',{text:'斗六市里界之外'}),el('p',{class:'note',text:'此處不在斗六市 40 里的官方里界內。'}));draw();return}
  const g=gs[gi],items=[el('strong',{text:g.name+(neis?' · '+ranges(neis)+' 鄰':n?' · 推估第 '+n+' 鄰':'')})];
  const list=neis||(n?[n]:[]);
  if(list.length){const kv=el('dl',{class:'kv'});const seen=[new Map,new Map];for(const x of list)g.district.get(x).forEach((d,l)=>seen[l].set(d.label,d));
    for(const l of [0,1])kv.append(el('dt',{text:LEVEL[l]}),el('dd',{},...[...seen[l].values()].flatMap((d,i)=>[i?el('br'):null,schoolLinks(d)])));items.push(kv);
    if(list.some(x=>g.district.get(x)[0].kind==='pending'))items.push(el('p',{class:'warn',text:'社口里第 12 鄰須依永昌東街南北側判定：北側為鎮西、鎮南自由學區，南側為鎮南國小。'}));
    items.push(el('p',{class:'note',text:neis?'深色範圍為這些鄰的推估色塊。推估鄰界以 50 公尺內門牌推估，非官方鄰界。':'推估鄰界以 50 公尺內門牌推估，非官方鄰界；請以門牌查詢確認登記鄰別。'}))}
  else items.push(el('p',{class:'note',text:'此處沒有推估色塊。推估只涵蓋門牌 50 公尺內的範圍。'}));
  if(gv()!==String(gi))items.push(el('div',{class:'acts'},el('button',{type:'button',text:'查看'+g.name+'各鄰',onclick:()=>{setTab('area');setVillage(String(gi))}})));
  fill(box,items);draw()}
function choose(row,move){
  const s=gs[row.gi].sites[row.si],candidates=matchingRowsAt.get(siteKey(s));
  if(candidates.length>1)showCandidates(candidates,row);
  else showAddress($('detail'),row);
  if(move)fitBox([s[0],s[1],s[0],s[1]]);
  else draw();
}
function contains(x,y,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [a,b]=ring[j],[c,d]=ring[i];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)yes=!yes}return yes}
function pick(x,y){const k=(bounds[2]-bounds[0])/w,S=current();
  for(const s of pinList(S)){if(Math.hypot(x-s.site.x,y-s.site.y)<k*12)return selectSchool(s.name)}
  const gi=gs.findIndex(g=>x>=g.box[0]&&x<=g.box[2]&&y<=g.box[1]&&y>=g.box[3]&&contains(x,y,g.ring));
  const detail=detailShown(k),showDots=$('dots').checked&&detail,showMarks=$('marks').checked&&(state.audit||k<2)&&detail;
  let best=k*9,found=null;
  if(showDots||showMarks)for(const [j,m] of visible)for(const si of m.sites){const site=gs[j].sites[si],distance=Math.hypot(x-site[0],y-site[1]);if((showDots||site[3])&&distance<best){best=distance;found=site}}
  if(found){state.focus=null;const candidates=matchingRowsAt.get(siteKey(found));if(candidates.length===1)return choose(candidates[0],false);showCandidates(candidates);draw();return}
  state.focus=null;let n=null;if(gi>=0){const g=gs[gi];for(const [si,flat] of g.cells){const s=g.sites[si];if(Math.abs(x-s[0])>50||Math.abs(y-s[1])>50)continue;let ring=[];for(let j=0;j<flat.length;j+=2)ring.push([s[0]+flat[j]/100,s[1]+flat[j+1]/100]);if(contains(x,y,ring)){n=s[2];break}}}
  showArea(gi,n,null)}

// 分頁
const TABS=['school','address','area','audit'];
function setTab(name,focus=false){state.tab=name;$('panel').dataset.tab=name;for(const t of TABS){const on=t===name,b=$('tab-'+t);b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;$('pane-'+t).hidden=!on}if(focus)$('tab-'+name).focus()}
for(const t of TABS){$('tab-'+t).onclick=()=>setTab(t);$('tab-'+t).onkeydown=e=>{const i=TABS.indexOf(t);let j=null;if(e.key==='ArrowRight')j=(i+1)%TABS.length;if(e.key==='ArrowLeft')j=(i+TABS.length-1)%TABS.length;if(e.key==='Home')j=0;if(e.key==='End')j=TABS.length-1;if(j!==null){e.preventDefault();setTab(TABS[j],true)}}}
__BRIDGE__
function resize(){w=stage.clientWidth;h=stage.clientHeight;dpr=window.devicePixelRatio||1;cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);patterns.clear();fit()}
$('village').onchange=()=>setVillage(gv());$('nei').onchange=refresh;let debounce;$('query').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(refresh,90)};
$('schoolQuery').oninput=renderSchoolPane;$('schoolQuery').onkeydown=e=>{if(e.key==='Enter'){const q=$('schoolQuery').value.trim(),hit=schoolOrder.filter(s=>q&&s.name.includes(q));if(hit.length===1)selectSchool(hit[0].name)}};
for(const r of document.querySelectorAll('input[name=color]'))r.onchange=()=>{state.color=r.value;renderLegend();draw()};
for(const r of document.querySelectorAll('input[name=ledgerLevel]'))r.onchange=()=>{state.ledgerLevel=+r.value;renderLedger()};
$('ledgerSchool').onchange=()=>selectSchool($('ledgerSchool').value||null,{tab:false});$('download').onclick=downloadCSV;
for(const id of ['area','dots','marks','pins'])$(id).onchange=draw;$('fit').onclick=fit;$('closeInspector').onclick=()=>closeInspector();
$('home').onclick=()=>{$('query').value='';state.school=null;state.audit=0;state.focus=null;$('ledgerSchool').value='';const r=document.querySelector('input[name=audit][value="0"]');if(r)r.checked=true;setVillage('')};
$('up').onclick=()=>zoom(1);$('down').onclick=()=>zoom(-1);$('use').onchange=()=>{$('use').checked?start():offline('離線門牌與鄰界圖層')};new ResizeObserver(resize).observe(stage);resize();setVillage('');start();
