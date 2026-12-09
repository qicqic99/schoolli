const {chromium}=require('playwright'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),path=require('node:path');
const mapURL=pathToFileURL(path.resolve('dist/Douliu-TGOS-Map.html')).href;

async function checkAddressPicking(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(mapURL,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('離線'));
    assert.equal(await page.locator('#use').isChecked(),false);
    const canvas=page.locator('#canvas'),detail=page.locator('#detail');
    const candidates=detail.getByRole('group',{name:'同點門牌候選'});

    // Searching one position centers that marker in the offline viewport.
    await page.fill('#query','文化里大同路279巷25號二樓之2');
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await canvas.click();
    assert.equal(await detail.locator('strong').innerText(),'文化里 大同路279巷25號二樓之2');
    assert.equal(await candidates.count(),0);

    await page.fill('#query','太平路48號');
    await page.getByText('2 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await canvas.click();
    const siwei=candidates.getByRole('button',{name:/四維里.*太平路48號/});
    const zhonghe=candidates.getByRole('button',{name:/中和里.*太平路48號/});
    assert.equal(await candidates.getByRole('button',{pressed:false}).count(),2);
    assert.match(await siwei.innerText(),/四維里第 8 鄰\s+國小\s+雲林國小\s+國中\s+斗六國中/);
    assert.match(await zhonghe.innerText(),/中和里第 8 鄰\s+國小\s+鎮西國小\s+國中\s+雲林國中/);
    await zhonghe.click();
    assert.equal(await zhonghe.getAttribute('aria-pressed'),'true');
    assert.equal(await detail.getByText('中和里 太平路48號',{exact:true}).count(),1);
    await siwei.click();
    assert.equal(await siwei.getAttribute('aria-pressed'),'true');
    assert.equal(await zhonghe.getAttribute('aria-pressed'),'false');
    assert.equal(await detail.getByText('四維里 太平路48號',{exact:true}).count(),1);

    await page.locator('#places').getByRole('button',{name:/中和里/}).click();
    assert.equal(await zhonghe.getAttribute('aria-pressed'),'true');
    assert.equal(await detail.getByText('中和里 太平路48號',{exact:true}).count(),1);

    await page.selectOption('#school',{label:'鎮西國小'});
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await canvas.click();
    assert.equal(await detail.locator('strong').innerText(),'中和里 太平路48號');
    assert.match(await detail.innerText(),/國小\s+鎮西國小\s+國中\s+雲林國中/);
    assert.equal(await candidates.count(),0);

    await page.selectOption('#school','');
    await page.selectOption('#village',{label:'四維里'});
    await page.selectOption('#nei','8');
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await canvas.click();
    assert.equal(await detail.locator('strong').innerText(),'四維里 太平路48號');
    assert.equal(await candidates.count(),0);
  }finally{
    await page.close();
  }
  console.log('Offline canvas picking, address candidates, address list selection and district/village/neighborhood filters verified');
}

(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
await checkAddressPicking(b);
const page=await b.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));const time=Date.now();
await page.goto(mapURL,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#total')?.textContent.includes('56,579'));
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('離線')||document.querySelector('#status').textContent.includes('街道底圖'),{},{timeout:25000});
console.log('Opened city overview',Date.now()-time,'ms',await page.locator('#total').innerText(),await page.locator('#status').innerText());assert.equal(await page.locator('#village option').count(),41);
const city=await page.evaluate(()=>({schools:gs.flatMap(g=>g.neis.filter(n=>g.school.get(n).some(s=>s==='待核對'))),unpainted:gs.flatMap(g=>g.neis.filter(n=>!g.labels[n])).length,coverage:gs.filter(g=>paths(g).polys.size>0).length}));assert.deepEqual(city,{schools:[],unpainted:6,coverage:40});
const v=await page.locator('#village option').evaluateAll(o=>o.filter(e=>e.value!=='').map(e=>[e.value,e.textContent]));for(const [id,name] of v){await page.selectOption('#village',id);assert((await page.locator('#nei option').count())>1,name);assert((await page.locator('#places button').count())>0,name)}
await page.selectOption('#village',{label:'文化里'});assert((await page.locator('#total').innerText()).includes('1,269'));await page.fill('#query','大同路470號');await page.waitForFunction(()=>indices.length===1);await page.locator('#places button').click();assert((await page.locator('#detail').innerText()).includes('斗六國小'));
await page.locator('#home').click();await page.selectOption('#audit','2');assert((await page.locator('#total').innerText()).includes('52 個位置'));await page.selectOption('#audit','1');assert((await page.locator('#total').innerText()).includes('987 個位置'));
await page.locator('#home').click();await page.selectOption('#village',{label:'社口里'});await page.selectOption('#nei','12');await page.locator('#places button').first().click();assert((await page.locator('#detail').innerText()).includes('永昌東街'));
await page.locator('#home').click();await page.selectOption('#village',{label:'三光里'});await page.selectOption('#nei','6');await page.locator('#places button').first().click();assert((await page.locator('#detail').innerText()).includes('重光國小'));
await page.fill('#query','不可能之門牌');await page.waitForFunction(()=>indices.length===0);await page.locator('#home').click();await page.locator('#up').click();await page.locator('#down').click();await page.uncheck('#dots');await page.check('#dots');
assert.deepEqual(errors,[]);console.log('40 villages, 835 rules, outliers, cross-village duplicate sites, town filters, address selection, no-match and controls verified');}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

