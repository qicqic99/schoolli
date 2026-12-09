'use strict';
const $=id=>document.getElementById(id),data=JSON.parse($('dataset').textContent),gs=data.groups,cv=$('canvas'),ctx=cv.getContext('2d'),stage=$('stage');
__SCHOOLS__
const palette=['#cf715f','#39a49b','#a392da','#d9b157','#6c9eca','#bd86ab','#95b361','#689d82','#d09461','#929ac5','#b89b62','#77b6cf','#cd778c','#8b9f61','#b18bbb','#63a899','#df9978','#819dc2','#b1b65f','#bd8c77','#a59bce'];
const color=n=>palette[(n*13)%palette.length];
const f=n=>n.toLocaleString('zh-TW'), norm=s=>s.normalize('NFKC').replace(/\s/g,'').replace(/^(雲林縣)?(斗六市)?/,'').replace(/-/g,'之').replace('路ㄧ段','路一段');
const opt=(s,t,v)=>s.add(new Option(t,v));gs.forEach((g,i)=>opt($('village'),g.name,i));
const cache=new Map, rows=[], districts=new Set, conflictsAt=new Map;
gs.forEach((g,gi)=>{const labels=new Map;for(const n of g.neis){const pair=schools(g.name,n);labels.set(n,pair);districts.add(pair[0])}g.school=labels;g.sites.forEach((s,si)=>{if(s[3]&2){const key=s[0]+','+s[1];if(!conflictsAt.has(key))conflictsAt.set(key,[]);conflictsAt.get(key).push(g.name+'第 '+s[2]+' 鄰')}for(const a of s[4])rows.push({gi,si,a,k:norm(g.name+a),n:s[2],scl:labels.get(s[2])[0]})})});
[...districts].sort().forEach(s=>opt($('school'),s.startsWith('待核對')?'待核對道路條件':s,s));
function paths(g){if(cache.has(g))return cache.get(g);const polys=new Map,lines=new Map,outline=new Path2D;outline.moveTo(...g.ring[0]);for(const p of g.ring.slice(1))outline.lineTo(...p);outline.closePath();
for(const [i,d] of g.cells){const [x,y,n]=g.sites[i];if(!polys.has(n))polys.set(n,new Path2D);const path=polys.get(n);path.moveTo(x+d[0]/100,y+d[1]/100);for(let j=2;j<d.length;j+=2)path.lineTo(x+d[j]/100,y+d[j+1]/100);path.closePath()}
for(const [a,b,x,y,X,Y] of g.edges){const key=Math.min(a,b)+','+Math.max(a,b);if(!lines.has(key))lines.set(key,new Path2D);const p=lines.get(key);p.moveTo(x,y);p.lineTo(X,Y)}
const obj={polys,lines,outline};cache.set(g,obj);return obj}
let w=1,h=1,dpr=1,bounds=[191000,2630000,216000,2609000],indices=[],visible=new Map,matchingRowsAt=new Map,sel=null,drawId=0,drag=null,frame=null,online=false,tiles=false,timer,levelTimer;
const canvas=cv;const send=(type,rest={})=>frame?.contentWindow?.postMessage({channel:'wenhua-map',type,...rest},'*');
function extent(boxes){return [Math.min(...boxes.map(b=>b[0])),Math.max(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.min(...boxes.map(b=>b[3]))]}
function fitBounds(b){const x=(b[0]+b[2])/2,y=(b[1]+b[3])/2,k=Math.max((b[2]-b[0])/w,(b[1]-b[3])/h,.09);bounds=[x-w*k/2,y+h*k/2,x+w*k/2,y-h*k/2];if(online)send('fit',{bounds});draw()}
function filtered(){return $('audit').value||$('query').value||$('nei').value||$('school').value}
function fit(){let box;if(!filtered()){const v=$('village').value;box=v===''?extent(gs.map(g=>g.box)):gs[+v].box}else if(visible.size){box=[Infinity,-Infinity,-Infinity,Infinity];for(const [gi,m] of visible)for(const si of m.sites){const [x,y]=gs[gi].sites[si];box=[Math.min(x,box[0]),Math.max(y,box[1]),Math.max(x,box[2]),Math.min(y,box[3])]}}else{draw();return}const pad=Math.max(45,(box[2]-box[0])*.03);fitBounds([box[0]-pad,box[1]+pad,box[2]+pad,box[3]-pad])}
function zoom(step){if(online)return send('zoom',{step});const [l,t,r,b]=bounds,x=(l+r)/2,y=(t+b)/2,k=Math.max(.08,Math.min(160,(r-l)/w*2**(-step)));fitBounds([x-w*k/2,y+h*k/2,x+w*k/2,y-h*k/2])}
const px=p=>[(p[0]-bounds[0])*w/(bounds[2]-bounds[0]),(bounds[1]-p[1])*h/(bounds[1]-bounds[3])];
function draw(){if(drawId)return;drawId=requestAnimationFrame(()=>{drawId=0;paint()})}
function paint(){const [l,t,r,b]=bounds,k=(r-l)/w,ky=(t-b)/h;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);
let labels=[];
for(let gi=0;gi<gs.length;gi++){const g=gs[gi],box=g.box,m=visible.get(gi);if(box[0]>r||box[2]<l||box[3]>t||box[1]<b)continue;
const {polys,lines,outline}=paths(g);ctx.setTransform(dpr/k,0,0,-dpr/ky,-l*dpr/k,t*dpr/ky);ctx.save();ctx.clip(outline);if(m&&$('area').checked){ctx.globalAlpha=.59;for(const n of m.neis){ctx.fillStyle=color(n);if(polys.has(n))ctx.fill(polys.get(n))}if(k<7){ctx.globalAlpha=.8;ctx.lineWidth=k*.9;ctx.strokeStyle='#504b43';for(const [key,p] of lines){if(key.split(',').some(v=>m.neis.has(+v)))ctx.stroke(p)}}}ctx.restore();ctx.lineWidth=k*(m?1.4:.8);ctx.strokeStyle=m?'#40584b':'#bac5b8';ctx.stroke(outline);
if(m){const v=$('village').value;if(k>4&&v===''){const vls=Object.values(g.labels);const p=vls[Math.floor(vls.length/2)];if(p)labels.push([p,g.name])}else if($('area').checked){for(const n of m.neis)if(g.labels[n])labels.push([g.labels[n],n+'鄰'])}}}
ctx.setTransform(dpr,0,0,dpr,0,0);
const detail=k<4||!!filtered();
for(const [gi,m] of visible){const g=gs[gi];if(!detail)continue;for(const si of m.sites){const s=g.sites[si],[x,y]=px(s);if(x< -7||y< -7||x>w+7||y>h+7)continue;
if($('dots').checked){ctx.beginPath();ctx.arc(x,y,k<1?3:1.7,0,Math.PI*2);ctx.fillStyle='#38594f';ctx.fill()}
if(s[3]&&($('audit').value||k<2)){ctx.beginPath();ctx.lineWidth=1.8;ctx.strokeStyle=s[3]&2?'#7c388d':s[3]&1?'#b62758':'#21639e';if(s[3]&1)ctx.arc(x,y,5,0,Math.PI*2);else ctx.rect(x-4,y-4,8,8);ctx.stroke()}}}
ctx.textAlign='center';ctx.font='600 12px sans-serif';const placed=[];for(const [p,text] of labels){const [x,y]=px(p),half=ctx.measureText(text).width/2+3;if(x<0||y<0||x>w||y>h||placed.some(([u,v,a])=>Math.abs(x-u)<half+a&&Math.abs(y-v)<15))continue;placed.push([x,y,half]);ctx.strokeStyle='white';ctx.lineWidth=3.3;ctx.strokeText(text,x,y);ctx.fillStyle='#243f33';ctx.fillText(text,x,y)}
if(sel){const s=gs[sel.gi].sites[sel.si],[x,y]=px(s);if(s[5]!==null){const [X,Y]=px(gs[sel.gi].sites[s[5]]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.setLineDash([3,3]);ctx.strokeStyle='#174a78';ctx.stroke();ctx.setLineDash([])}ctx.beginPath();ctx.arc(x,y,9,0,2*Math.PI);ctx.strokeStyle='#172b24';ctx.lineWidth=2;ctx.stroke()}}
const gv=()=> $('village').value;
function siteKey([x,y]){return x+','+y}
function refresh(){
const q=norm($('query').value),v=gv(),n=$('nei').value,school=$('school').value,a=+$('audit').value;
indices=[];visible=new Map;matchingRowsAt=new Map;sel=null;
for(const row of rows){
  if((v!==''&&row.gi!==+v)||(n&&row.n!==+n)||(school&&school!==row.scl)||(q&&!row.k.includes(q)))continue;
  const site=gs[row.gi].sites[row.si];
  if(a&&!(site[3]&a))continue;
  indices.push(row);
  if(!visible.has(row.gi))visible.set(row.gi,{sites:new Set,neis:new Set});
  const village=visible.get(row.gi);
  village.sites.add(row.si);
  village.neis.add(row.n);
  const key=siteKey(site);
  if(!matchingRowsAt.has(key))matchingRowsAt.set(key,[]);
  matchingRowsAt.get(key).push(row);
}
$('total').textContent=f(indices.length)+' 筆門牌 · '+f(matchingRowsAt.size)+' 個位置'+(indices.length>60?'（先列 60 筆）':'');$('places').replaceChildren();
for(const row of indices.slice(0,60)){const button=document.createElement('button');button.textContent=gs[row.gi].name+' '+row.a+' · '+row.n+'鄰';button.onclick=()=>choose(row,true);$('places').append(button)}$('detail').textContent='選取門牌可查看登記鄰別和學區。';fit()}
function setVillage(v){$('village').value=v;$('nei').replaceChildren(new Option(v===''?'先選里':'全部鄰',''));$('nei').disabled=v==='';if(v!=='')for(const n of gs[+v].neis)opt($('nei'),n+' 鄰',n);refresh()}
function showAddress(box,row){
  sel=row;
  box.replaceChildren();
  const g=gs[row.gi],s=g.sites[row.si],title=document.createElement('strong');
  title.textContent=g.name+' '+row.a;
  box.append(title);
  const add=str=>{const d=document.createElement('div');d.textContent=str;box.append(d)};
  const [elementary,juniorHigh]=g.school.get(row.n);
  add('登記第 '+row.n+' 鄰');
  add('國小　'+elementary);
  add('國中　'+juniorHigh);
  add('登記里界'+(s[3]&1?'外':'內')+' · TWD97 '+s[0]+', '+s[1]);
  if(s[3]&2)add('同一座標的登記：'+conflictsAt.get(siteKey(s)).join('、')+'。此處未用於上色。');
  if(s[3]&4){const nn=g.sites[s[5]];add('最近門牌 '+nn[4][0]+'，登記第 '+nn[2]+' 鄰，相距 '+Math.hypot(s[0]-nn[0],s[1]-nn[1]).toFixed(1)+' 公尺。')}
  if(s[3]&8)add('有多個等距最近點，鄰別不同。');
}
function showCandidates(candidates,selected=null){
  sel=null;
  const box=$('detail'),address=document.createElement('div');
  const heading=document.createElement('strong'),list=document.createElement('div');
  heading.textContent='此位置有 '+f(candidates.length)+' 筆符合條件的門牌';
  list.className='address-candidates';
  list.setAttribute('role','group');
  list.setAttribute('aria-label','同點門牌候選');
  const buttons=candidates.map(row=>{
    const g=gs[row.gi], [elementary,juniorHigh]=g.school.get(row.n);
    const button=document.createElement('button');
    button.textContent='雲林縣斗六市'+g.name+row.a+'\n登記 '+g.name+'第 '+row.n+' 鄰\n國小　'+elementary+'\n國中　'+juniorHigh;
    button.setAttribute('aria-pressed',String(row===selected));
    button.onclick=()=>{
      buttons.forEach(candidate=>candidate.setAttribute('aria-pressed',String(candidate===button)));
      showAddress(address,row);
      draw();
    };
    return button;
  });
  list.append(...buttons);
  box.replaceChildren(heading,list,address);
  if(selected)showAddress(address,selected);
}
function choose(row,move){
  const s=gs[row.gi].sites[row.si],candidates=matchingRowsAt.get(siteKey(s));
  if(candidates.length>1)showCandidates(candidates,row);
  else showAddress($('detail'),row);
  if(move)fitBounds([s[0]-75,s[1]+75,s[0]+75,s[1]-75]);
  else draw();
}
function contains(x,y,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [a,b]=ring[j],[c,d]=ring[i];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)yes=!yes}return yes}
function pick(x,y){const k=(bounds[2]-bounds[0])/w,gi=gs.findIndex(g=>x>=g.box[0]&&x<=g.box[2]&&y<=g.box[1]&&y>=g.box[3]&&contains(x,y,g.ring));if(k>4&&gv()===''&&!filtered()&&gi>=0)return setVillage(String(gi));
let best=k*9,found=null;
const showDots=$('dots').checked;
for(const [j,m] of visible)for(const si of m.sites){
  const site=gs[j].sites[si],distance=Math.hypot(x-site[0],y-site[1]);
  if((showDots||site[3])&&distance<best){best=distance;found=site}
}
if(found){
  const candidates=matchingRowsAt.get(siteKey(found));
  if(candidates.length===1)return choose(candidates[0],false);
  showCandidates(candidates);
  draw();
  return;
}
sel=null;let n=null;if($('area').checked&&gi>=0&&visible.has(gi)){const g=gs[gi],m=visible.get(gi);for(const [si,flat] of g.cells){const s=g.sites[si];if(!m.neis.has(s[2])||Math.abs(x-s[0])>50||Math.abs(y-s[1])>50)continue;let ring=[];for(let j=0;j<flat.length;j+=2)ring.push([s[0]+flat[j]/100,s[1]+flat[j+1]/100]);if(contains(x,y,ring)){n=s[2];break}}}
$('detail').textContent=gi<0?'此處位於斗六市里界之外。':gs[gi].name+(n?' · 推估第 '+n+' 鄰':' · 此處無符合條件的推估色塊');draw()}
__BRIDGE__
function resize(){w=stage.clientWidth;h=stage.clientHeight;dpr=window.devicePixelRatio||1;cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);fit()}
$('village').onchange=()=>setVillage(gv());for(const id of ['nei','audit','school'])$(id).onchange=refresh;let debounce;$('query').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(refresh,90)};
for(const id of ['area','dots'])$(id).onchange=draw;$('fit').onclick=fit;$('home').onclick=()=>{$('query').value='';$('school').value='';$('audit').value='';setVillage('')};$('up').onclick=()=>zoom(1);$('down').onclick=()=>zoom(-1);$('use').onchange=()=>{$('use').checked?start():offline('離線門牌與鄰界圖層')};new ResizeObserver(resize).observe(stage);resize();setVillage('');start();

