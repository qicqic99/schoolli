const {chromium}=require('playwright'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),path=require('node:path'),fs=require('node:fs');
const mapURL=pathToFileURL(path.resolve('dist/Douliu-TGOS-Map.html')).href;

async function openOffline(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.route(/^https?:\/\//,route=>route.abort());
  await page.goto(mapURL,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('離線'));
  return {page,errors};
}

// 地圖縮放會讓出條件標籤與縮放鈕，結果不一定在畫布正中央；直接點第一筆結果的位置。
async function clickFirstResult(page){
  const [x,y]=await page.evaluate(()=>{const r=indices[0];return px(gs[r.gi].sites[r.si])});
  await page.locator('#canvas').click({position:{x,y}});
}

async function checkAddressPicking(browser){
  const {page,errors}=await openOffline(browser);
  try{
    assert.equal(await page.locator('#use').isChecked(),false);
    const detail=page.locator('#detail');
    const candidates=detail.getByRole('group',{name:'同點門牌候選'});

    // Searching one position centers that marker in the offline viewport.
    await page.click('#tab-address');
    await page.fill('#query','文化里大同路279巷25號二樓之2');
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await clickFirstResult(page);
    assert.equal(await detail.locator('strong').innerText(),'文化里 大同路279巷25號二樓之2');
    assert.equal(await candidates.count(),0);

    // Hiding the address-point layer stops the canvas from picking that address.
    await page.uncheck('#dots');await page.uncheck('#marks');
    await clickFirstResult(page);
    assert.notEqual(await detail.locator('strong').first().innerText(),'文化里 大同路279巷25號二樓之2');
    await page.check('#dots');await page.check('#marks');

    await page.fill('#query','太平路48號');
    await page.getByText('2 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await clickFirstResult(page);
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

    // A school filter combines with the address query and is shown as a removable condition.
    await page.click('#tab-school');
    await page.locator('#schoolList').getByRole('button',{name:/鎮西國小/}).click();
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await clickFirstResult(page);
    assert.equal(await detail.locator('strong').first().innerText(),'中和里 太平路48號');
    assert.match(await detail.innerText(),/國小\s+鎮西國小\s+國中\s+雲林國中/);
    assert.equal(await candidates.count(),0);

    await page.getByRole('button',{name:'移除條件：鎮西國小學區'}).click();
    await page.click('#tab-area');
    await page.selectOption('#village',{label:'四維里'});
    await page.selectOption('#nei','8');
    await page.getByText('1 筆門牌 · 1 個位置',{exact:true}).waitFor();
    await clickFirstResult(page);
    assert.equal(await detail.locator('strong').first().innerText(),'四維里 太平路48號');
    assert.equal(await candidates.count(),0);
    assert.deepEqual(errors,[]);
  }finally{
    await page.close();
  }
  console.log('Offline canvas picking, address candidates, dot layer toggle, address list selection and school/village/neighborhood filters verified');
}

async function checkSchoolLens(browser){
  const {page,errors}=await openOffline(browser);
  try{
    // The school lens is the default; searching narrows the list and selecting fills the card, coverage list, map scope and ledger.
    assert.equal(await page.locator('#tab-school').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('#schoolList button').count(),19);
    await page.fill('#schoolQuery','鎮東');
    assert.equal(await page.locator('#schoolList button').count(),1);
    await page.locator('#schoolList').getByRole('button',{name:/鎮東國小/}).click();
    const card=page.locator('#schoolCard');
    assert.equal(await card.locator('h2').innerText(),'鎮東國小');
    assert.match(await card.innerText(),/文化路205號[\s\S]*門牌登記：鎮東里第 7 鄰/);
    assert.match(await card.innerText(),/學區里數\s+7\s+學區鄰數\s+100\s+門牌筆數\s+7,088/);
    assert.equal(await page.locator('#total').innerText(),'7,088 筆門牌 · 5,246 個位置');
    assert.equal(await page.getByRole('button',{name:'移除條件：鎮東國小學區'}).count(),1);
    const wenhua=page.locator('#coverage button',{hasText:'文化里'});
    assert.match(await wenhua.innerText(),/1–2、8–11、14–16、18 鄰[\s\S]*自由學區[\s\S]*3–7、12–13、17、19–20 鄰 · 與斗六國小共用/);
    assert.equal(await page.evaluate(()=>state.school),'鎮東國小');
    assert.match(await page.locator('#ledgerSummary').innerText(),/^鎮東國小學區 · 10 列 · 100 鄰 · 門牌 7,088 筆$/);

    // Coverage rows locate their neighborhoods on the map.
    await wenhua.click();
    assert.match(await page.locator('#detail strong').first().innerText(),/^文化里 · 1–20 鄰$/);
    assert.match(await page.locator('#detail').innerText(),/國小\s+鎮東國小[\s\S]*自由學區/);

    // The ledger can switch to junior-high districts for the selected primary school's neighborhoods.
    await page.locator('label[for=ledger-junior]').click();
    assert.match(await page.locator('#ledgerSummary').innerText(),/^鎮東國小學區內各鄰的國中學區/);
    await page.locator('label[for=ledger-primary]').click();

    // CSV holds one row per registered neighborhood in the selected district.
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    assert.equal(download.suggestedFilename(),'斗六市115學年度學區里鄰_鎮東國小.csv');
    const bytes=fs.readFileSync(await download.path());
    assert.deepEqual([...bytes.subarray(0,3)],[0xef,0xbb,0xbf],'CSV 以 UTF-8 BOM 開頭，Excel 才能正確辨識');
    const lines=bytes.subarray(3).toString('utf8').trim().split(/\r\n/);
    assert.equal(lines[0],'里,鄰,國小學區,國小學區類型,國中學區,國中學區類型,門牌筆數,門牌位置數,推估色塊');
    assert.equal(lines.length,101);
    assert.match(lines.find(l=>l.startsWith('文化里,3,')),/^文化里,3,鎮東國小、斗六國小（自由學區）,自由學區,斗六國中,一般,68,\d+,有$/);

    // Selecting a junior high switches the map coloring; pending road conditions stay visible for 鎮西國小.
    await page.getByRole('button',{name:'取消選擇'}).click();
    await page.locator('#schoolList').getByRole('button',{name:/斗六國中/}).click();
    assert.equal(await page.locator('#color-junior').isChecked(),true);
    assert.equal(await page.getByRole('group',{name:'國中學區色票'}).getByRole('button').count(),5);
    await page.getByRole('button',{name:'取消選擇'}).click();
    await page.locator('#schoolList').getByRole('button',{name:/鎮西國小/}).click();
    assert.match(await page.locator('#coverage button',{hasText:'社口里'}).innerText(),/待核對[\s\S]*12 鄰 · 永昌東街南北側/);
    await page.getByRole('button',{name:'取消選擇'}).click();
    await page.locator('#schoolList').getByRole('button',{name:/重光國小/}).click();
    assert.match(await page.locator('#schoolCard').innerText(),/校址位於斗南鎮，不在本圖範圍/);

    // A full school name picks that level on Enter; a school with only general districts shows no stray text.
    await page.getByRole('button',{name:'取消選擇'}).click();
    await page.fill('#schoolQuery','石榴');
    assert.equal(await page.locator('#schoolList button').count(),2);
    await page.fill('#schoolQuery','石榴國小');
    await page.press('#schoolQuery','Enter');
    assert.equal(await page.locator('#schoolCard h2').innerText(),'石榴國小');
    assert.doesNotMatch(await page.locator('#schoolCard').innerText(),/null|undefined/);
    await page.click('#tab-area');
    await page.selectOption('#village',{label:'文化里'});
    assert.doesNotMatch(await page.locator('#areaTable').innerText(),/null|undefined/);
    await page.click('#tab-school');

    // Coloring by neighborhood remains available.
    await page.locator('label[for=color-nei]').click();
    assert.match(await page.locator('#legend').innerText(),/同鄰同色/);
    assert.deepEqual(errors,[]);
  }finally{
    await page.close();
  }
  console.log('School search, district card, coverage list, ledger levels, CSV download, junior coloring and out-of-city school verified');
}

(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
await checkAddressPicking(b);
await checkSchoolLens(b);
const page=await b.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));const time=Date.now();
await page.route(/^https?:\/\//,route=>route.abort());
await page.goto(mapURL,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('#total')?.textContent.includes('56,579'));
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('離線')||document.querySelector('#status').textContent.includes('街道底圖'),{},{timeout:25000});
console.log('Opened city overview',Date.now()-time,'ms',await page.locator('#total').innerText(),await page.locator('#status').innerText());assert.equal(await page.locator('#village option').count(),41);
const city=await page.evaluate(()=>({schools:gs.flatMap(g=>g.neis.filter(n=>g.school.get(n).some(s=>s==='待核對'))),unpainted:gs.flatMap(g=>g.neis.filter(n=>!g.labels[n])).length,coverage:gs.filter(g=>paths(g).polys.size>0).length,pins:schoolOrder.filter(s=>s.site).length}));assert.deepEqual(city,{schools:[],unpainted:6,coverage:40,pins:16});
await page.click('#tab-area');
const v=await page.locator('#village option').evaluateAll(o=>o.filter(e=>e.value!=='').map(e=>[e.value,e.textContent]));for(const [id,name] of v){await page.selectOption('#village',id);assert((await page.locator('#nei option').count())>1,name);assert((await page.locator('#places button').count())>0,name)}
await page.selectOption('#village',{label:'文化里'});assert((await page.locator('#total').innerText()).includes('1,269'));await page.click('#tab-address');await page.fill('#query','大同路470號');await page.waitForFunction(()=>indices.length===1);await page.locator('#places button').click();assert((await page.locator('#detail').innerText()).includes('斗六國小'));
await page.locator('#home').click();await page.click('#tab-audit');await page.check('input[name=audit][value="2"]');assert((await page.locator('#total').innerText()).includes('52 個位置'));await page.check('input[name=audit][value="1"]');assert((await page.locator('#total').innerText()).includes('987 個位置'));
await page.locator('#home').click();await page.getByRole('button',{name:'查看社口里第 12 鄰'}).click();await page.locator('#places button').first().click();assert((await page.locator('#detail').innerText()).includes('永昌東街'));
await page.locator('#home').click();await page.click('#tab-area');await page.selectOption('#village',{label:'三光里'});await page.selectOption('#nei','6');await page.locator('#places button').first().click();assert((await page.locator('#detail').innerText()).includes('重光國小'));
await page.click('#tab-address');await page.fill('#query','不可能之門牌');await page.waitForFunction(()=>indices.length===0);await page.locator('#home').click();await page.locator('#up').click();await page.locator('#down').click();await page.uncheck('#dots');await page.check('#dots');
assert.deepEqual(errors,[]);console.log('40 villages, 835 rules, 16 school sites, outliers, cross-village duplicate sites, town filters, address selection, no-match and controls verified');}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
