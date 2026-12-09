const primaryRules=[
['鎮西','鎮西 光興 太平 中和'],['鎮東','八德 信義'],['溝壩','溝埧 崙峯'],['梅林','梅林 湖山'],['石榴','榴中 榴北 榴南'],['溪洲','長安 溪洲 十三'],['保長','長平'],['林頭','重光 林頭'],['鎮南','嘉東 龍潭'],['公誠','公誠 正心 虎溪'],['久安','久安'],['雲林','公正 四維'],
['鎮西','社口:1-7 鎮南:1-8 保庄:16,19-24,44-45'],['鎮西、公誠','三平:1-3,13-14'],['鎮西、鎮南','社口:8-10'],['鎮南','社口:11,13-24 鎮南:9-29'],
['鎮東','忠孝:5,8,21 鎮東:1-24 文化:1-2,8-11,14-16,18 鎮北:14-23 明德:15-18'],['鎮東、斗六','文化:3-7,12-13,17,19-20'],['鎮東、公誠','鎮北:13 明德:14,19'],['溝壩','三光:1-5 江厝:1-12'],['重光','三光:6-11'],['保長','保庄:1-15,17-18,25-43'],['公誠','三平:4-12,15-31 明德:1-13,20-26 鎮北:1-12'],['久安','江厝:17-18'],['久安、重光','江厝:13-16'],['雲林','仁愛:9-20 成功:19-23'],['雲林、斗六','成功:10-13 仁愛:5-8'],['斗六','文化:21 成功:1-9,14-18 忠孝:1-4,6-7,9-20 仁愛:1-4']];
const juniorRules=[['斗六','公誠 成功 鎮東 文化 鎮北 八德 忠孝 信義 林頭 仁愛 長安 四維 明德 溪洲:1-14,29-30'],['斗六、雲林','三平 公正'],['斗六、石榴、林內','十三'],['斗六、東和','重光'],['斗六、石榴','溪洲:15-28'],['雲林','虎溪 正心 長平 保庄 久安 龍潭 江厝 三光 溝埧 崙峯 嘉東 光興 中和 鎮西 鎮南 社口 太平'],['石榴','榴中 榴北 榴南 梅林 湖山']];
function compileRules(rules,suffix){const m=new Map;for(const [names,entries] of rules){const schools=names.split('、').map(s=>s+suffix).join('、')+(names.includes('、')?'（自由學區）':'');for(const entry of entries.split(' ')){const [v,r]=entry.split(':');if(!r){m.set(v+'里',schools);continue}for(const part of r.split(',')){const [a,b=a]=part.split('-').map(Number);for(let n=a;n<=b;n++)m.set(v+'里/'+n,schools)}}}return m}
const primary=compileRules(primaryRules,'國小'),junior=compileRules(juniorRules,'國中');
function schools(v,n){return [v==='社口里'&&n===12?'待核對永昌東街南北側（北側為鎮西、鎮南自由學區；南側為鎮南國小）':primary.get(v+'/'+n)||primary.get(v)||'待核對',junior.get(v+'/'+n)||junior.get(v)||'待核對']}

// 學區字串轉為結構：single 一般學區、free 自由學區、pending 道路條件待核對。
// 社口里第 12 鄰：北側為鎮西、鎮南自由學區，南側為鎮南國小，兩校都列入待核對。
function districtOf(label){if(label.startsWith('待核對'))return {kind:'pending',schools:['鎮西國小','鎮南國小'],label};const free=label.endsWith('（自由學區）');return {kind:free?'free':'single',schools:label.replace('（自由學區）','').split('、'),label}}
