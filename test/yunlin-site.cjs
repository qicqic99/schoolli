const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { launchSiteBrowser } = require('./site-browser.cjs');
const fs = require('node:fs');
const zlib = require('node:zlib');
let server, browser, origin;
before(async () => {
  ({ server, browser, origin } = await launchSiteBrowser());
});
after(async () => { await browser?.close(); server?.kill(); });
// Acceptance uses the built, unmodified Yunlin site over HTTP. Only external traffic is blocked.
async function open(t, hash = '#/', viewport = { width: 1440, height: 1000 }) {
  const page = await browser.newPage({ timezoneId: 'Asia/Taipei', viewport });
  page.setDefaultTimeout(15000);
  t.after(() => page.close());
  const requests = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    requests.push(url.pathname);
    return route.continue();
  });
  await page.goto(origin + '/' + hash);
  if (hash === '#/') await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  return { page, requests };
}
const gzipBytes = path => zlib.gzipSync(fs.readFileSync('dist' + (path === '/' ? '/index.html' : path)), { level: 9 }).length;
const packages = requests => requests.filter(path => /^\/regions\//.test(path));

test('real Yunlin overview shows all county statuses and known gaps within the first-load budget', async t => {
  const { page, requests } = await open(t);
  const table = page.getByRole('table', { name: '各縣市收錄狀態' });
  await table.waitFor();
  assert.equal(await table.locator('tbody tr').count(), 22);
  assert.match(await table.getByRole('row').filter({ hasText: '雲林縣' }).innerText(), /已收錄.*20/s);
  assert.equal(await table.locator('tbody tr').filter({ hasText: '尚未收錄' }).count(), 21);
  for (const [name, reason] of [['基隆市', '門牌資料未公開'], ['宜蘭縣', '門牌資料未公開'], ['連江縣', '門牌資料未公開'], ['連江縣', '查無學區公告'], ['澎湖縣', 'TM2 119'], ['金門縣', '學區公告不以鄰劃分'], ['金門縣', 'TM2 119'], ['苗栗縣', '線上查詢']])
    assert.ok((await table.getByRole('row').filter({ hasText: name }).innerText()).includes(reason), name);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(packages(requests), []);
  assert.deepEqual(requests.filter(path => /\/(schools|villages|addresses)\.json$/.test(path)), []);
  const assets = requests.filter(path => !path.endsWith('.woff2')).map(path => ({ path, bytes: gzipBytes(path) }));
  const bytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  assert.ok(bytes <= 500000, `${bytes} gzip bytes`);
  t.diagnostic(`Overview: ${assets.length} non-font HTTP responses, ${bytes} gzip level 9 bytes`);
});

test('all twenty real Yunlin towns can be entered from overview and each HTTP package meets its budget', async t => {
  const { page, requests } = await open(t, '#/?county=10009');
  const towns = ['斗六市','斗南鎮','虎尾鎮','西螺鎮','土庫鎮','北港鎮','古坑鄉','大埤鄉','莿桐鄉','林內鄉','二崙鄉','崙背鄉','麥寮鄉','東勢鄉','褒忠鄉','臺西鄉','元長鄉','四湖鄉','口湖鄉','水林鄉'];
  for (const [index, town] of towns.entries()) {
    await page.goto(origin + '/#/?county=10009');
    const start = requests.length;
    await page.getByRole('region', { name: '雲林縣鄉鎮市區' }).getByRole('button', { name: town, exact: true }).click();
    const card = page.getByRole('region', { name: '鄉鎮市區說明' });
    await card.waitFor();
    assert.match(await card.innerText(), /已收錄/);
    assert.deepEqual(packages(requests.slice(start)), []);
    const code = `10009${String(index + 1).padStart(2, '0')}0`;
    await card.getByRole('link', { name: `進入${town}`, exact: true }).click();
    await page.getByRole('heading', { name: town, exact: true }).waitFor();
    await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().waitFor();
    assert.deepEqual(packages(requests.slice(start)), [`/regions/${code}.json`]);
    const bytes = gzipBytes(`/regions/${code}.json`);
    assert.ok(bytes <= 1000000000, `${town}: ${bytes}`);
    t.diagnostic(`${code} ${town}: ${bytes} gzip level 9 bytes`);
  }
});

async function search(page, query) {
  await page.getByRole('searchbox', { name: '搜尋', exact: true }).fill(query);
  await page.getByRole('searchbox', { name: '搜尋', exact: true }).press('Enter');
  await page.getByRole('heading', { name: '全國搜尋', exact: true }).waitFor();
}

test('village search enters Gukeng and Tianxin neighborhoods 1–11 retain the announced junior split', async t => {
  const { page, requests } = await open(t);
  await search(page, '古坑鄉田心村');
  const result = page.getByRole('link', { name: /田心村/ });
  await result.waitFor();
  assert.deepEqual(packages(requests), []);
  await result.click();
  await page.getByRole('heading', { name: '古坑鄉', exact: true }).waitFor();
  await page.getByLabel('一覽表學級').selectOption('junior');
  const rows = page.getByRole('table', { name: '學區里鄰一覽表' }).getByRole('row').filter({ has: page.locator('td') });
  assert.equal(await rows.count(), 11);
  for (let n = 1; n <= 11; n++) {
    const row = rows.filter({ has: page.getByRole('button', { name: `田心村第 ${n} 鄰`, exact: true }) });
    assert.match(await row.innerText(), n <= 9 ? /雲林國中/ : /古坑國中小/);
    assert.doesNotMatch(await row.innerText(), n <= 9 ? /古坑國中小/ : /雲林國中/);
  }
  assert.deepEqual(packages(requests), ['/regions/10009070.json']);
});

test('locality address search finds Baozhu and shared road search waits for a township choice', async t => {
  const { page, requests } = await open(t);
  await search(page, '保竹70號');
  const address = page.getByRole('link', { name: /保竹70號/ });
  await address.waitFor();
  assert.deepEqual(packages(requests), ['/regions/10009010.json']);
  await address.click();
  await page.getByRole('region', { name: '門牌答案', exact: true }).waitFor();
  assert.match(page.url(), /r\/10009010/);
  assert.match(await page.getByRole('region', { name: '門牌答案', exact: true }).innerText(), /保庄里.*保竹70號/s);
  const start = requests.length;
  await search(page, '中山路');
  const results = page.getByRole('region', { name: '搜尋結果' });
  await results.getByRole('link', { name: /斗六市.*中山路/ }).waitFor();
  assert.match(await results.innerText(), /該路段收錄門牌 \d+ 筆/);
  assert.match(await results.locator('article').filter({ has: page.getByRole('link', { name: '雲林縣西螺鎮：中山路', exact: true }) }).innerText(), /該路段收錄門牌 526 筆/);
  assert.match(await results.locator('article').filter({ has: page.getByRole('link', { name: '雲林縣斗六市：中山路', exact: true }) }).innerText(), /該路段收錄門牌 1118 筆/);
  assert.deepEqual(packages(requests.slice(start)), []);
});

test('Yunlin Junior school card is complete and its real cross-town ledger links to Tianxin 1–9', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '雲林國中', exact: true }).click();
  const card = page.getByRole('region', { name: '學校卡' });
  await card.waitFor();
  assert.match(await card.innerText(), /\n完整\n/);
  const rows = page.getByRole('table', { name: '學區里鄰一覽表' }).getByRole('row').filter({ has: page.getByRole('cell', { name: '田心村', exact: true }) });
  assert.equal(await rows.count(), 9);
  for (let n = 1; n <= 9; n++) {
    const cells = await rows.nth(n - 1).getByRole('cell').allTextContents();
    assert.deepEqual(cells.slice(0, 3), ['10009070', '田心村', String(n)]);
  }
  assert.deepEqual(packages(requests), ['/regions/10009010.json']);
  await rows.first().getByRole('link', { name: '到該區地圖' }).click();
  await page.getByRole('heading', { name: '古坑鄉', exact: true }).waitFor();
  assert.match(page.url(), /r\/10009070/);
  assert.deepEqual(packages(requests), ['/regions/10009010.json', '/regions/10009070.json']);
});

test('cross-town schools show actual sites and Donghe preserves both unmapped localities', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  for (const [name, address] of [['重光國小','溫厝1號'], ['東和國中','文化路130號'], ['林內國中','長源200號']]) {
    await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name, exact: true }).click();
    const card = page.getByRole('region', { name: '學校卡' });
    await card.getByRole('heading', { name, exact: true }).waitFor();
    const text = await card.innerText();
    assert.ok(text.includes(address), text);
    assert.doesNotMatch(text, /校址未對應|校址尚未收錄/);
    if (name === '東和國中') {
      assert.match(text, /不完整：有對不到村里的範圍/);
      assert.match(text, /圳頭坑/); assert.match(text, /石仔坑/);
    }
  }
  assert.deepEqual(packages(requests), ['/regions/10009010.json']);
});

async function addressAnswer(page, code, village, address) {
  await page.goto(origin + `/#/r/${code}?lens=address&q=${encodeURIComponent(village + address)}`);
  try {
    await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: `${village} ${address}`, exact: true }).click();
  } catch (error) { throw new Error(await page.locator('main').innerText(), { cause: error }); }
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  return card;
}

test('real Zhengxing even lane, odd lane and no-lane answers retain the announcement conditions and gender', async t => {
  const { page } = await open(t);
  for (const [address, expected] of [['福興路118巷5號', /中山國小/], ['福興路103巷13號', /待核對.*文昌國小/s], ['福興路100號', /待核對.*公告未載明/s]]) {
    const card = await addressAnswer(page, '10009040', '正興里', address);
    const text = await card.innerText();
    assert.match(text, /門牌登記：正興里第 5 鄰/);
    assert.match(text, expected);
    if (address.includes('118巷')) { assert.match(text, /福興路雙號巷/); assert.doesNotMatch(text, /文昌國小/); }
    if (address.includes('103巷')) { assert.match(text, /單號巷（福興路以西）/); assert.doesNotMatch(text, /中山國小/); }
    assert.match(text, /男生：西螺國中/);
    assert.match(text, /女生：東南國中/);
  }
});

test('Zhongshan school selection counts only the 38 even-lane addresses in Zhengxing 5, 7, 14 and 16', async t => {
  const { page } = await open(t, '#/r/10009040');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '正興里' });
  await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '中山國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  const ledger = page.getByRole('table', { name: '學區里鄰一覽表' });
  let belonging = 0;
  for (const [n, count] of [[5, 6], [7, 0], [14, 14], [16, 18]]) {
    const row = ledger.getByRole('row').filter({ has: page.getByRole('button', { name: `正興里第 ${n} 鄰`, exact: true }) });
    const cells = await row.getByRole('cell').allTextContents();
    belonging += Number(cells[5].replaceAll(',', ''));
    assert.equal(cells[6], '0');
    await page.getByLabel('鄰', { exact: true }).selectOption(String(n));
    const addresses = await page.getByLabel('門牌清單', { exact: true }).getByRole('button').allTextContents();
    assert.equal(addresses.length, count);
    for (const address of addresses) assert.match(address, /福興路\d*[02468]巷/);
  }
  assert.equal(belonging, 38);
});

test('Daxin first neighborhood uses Raoping while the other neighborhoods use Daxin; Chao-cuo remains pending', async t => {
  const { page } = await open(t);
  let card = await addressAnswer(page, '10009040', '大新里', '大新165之23號');
  assert.match(await card.innerText(), /第 1 鄰.*饒平國小/s);
  assert.match(await card.innerText(), /新宅部落/);
  // Check every remaining registered neighborhood through real address selection.
  await page.goto(origin + '/#/r/10009040');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '大新里' });
  for (let n = 2; n <= 16; n++) {
    await page.getByLabel('鄰', { exact: true }).selectOption(String(n));
    await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
    card = page.getByRole('region', { name: '門牌答案', exact: true });
    assert.match(await card.innerText(), /大新國小/);
    assert.doesNotMatch(await card.innerText(), /饒平國小/);
  }
  card = await addressAnswer(page, '10009150', '潮厝村', '潮厝10號');
  assert.match(await card.innerText(), /待核對/);
  assert.match(await card.innerText(), /公告未列共用學校/);
  assert.match(await card.innerText(), /列為自由就學區/);
});

test('Yizhuang real address shows Erlun for boys and Erlun–Dongnan free choice for girls', async t => {
  const { page } = await open(t);
  const card = await addressAnswer(page, '10009110', '義庄村', '新庄路104號');
  assert.match(await card.innerText(), /男生：二崙國中/);
  assert.match(await card.innerText(), /女生：二崙國中、東南國中（自由學區）/);
  assert.match(await card.innerText(), /自由學區/);
});

test('Huben shows three junior schools and Fengtian 7–11 shows Dapi–Dongming free choice', async t => {
  const { page } = await open(t);
  let card = await addressAnswer(page, '10009100', '湖本村', '七星路18號');
  let text = await card.innerText();
  assert.match(text, /自由學區/);
  for (const school of ['石榴國中', '林內國中', '淵明國中']) assert.ok(text.includes(school));
  for (const [n, address] of [[7,'大埤路146號'], [8,'大埤路100號'], [9,'大埤路9巷10號'], [10,'大埤路59巷10弄1號'], [11,'大埤路9巷22弄10號']]) {
    card = await addressAnswer(page, '10009080', '豐田村', address);
    text = await card.innerText();
    assert.ok(text.includes(`門牌登記：豐田村第 ${n} 鄰`));
    assert.match(text, /自由學區/);
    assert.match(text, /大埤國中/); assert.match(text, /東明國中/);
  }
});

test('Wulang retains its branch campus and Jianguo retains both pending branches and their source text', async t => {
  const { page } = await open(t);
  let card = await addressAnswer(page, '10009160', '五榔村', '五榔10號');
  assert.match(await card.innerText(), /臺西國小（含五榔分校）/);
  card = await addressAnswer(page, '10009030', '建國里', '建國一村14號');
  const text = await card.innerText();
  assert.match(text, /待核對/);
  assert.match(text, /建國一、二村/);
  assert.match(text, /建國三、四村/);
  assert.match(text, /第 14 頁 P:7-4/);
  assert.match(text, /第 14 頁 P:7-9/);
  assert.match(text, /崇德國中/);
});

test('optional school disclosure matches the real announcement and includes Waldorf junior school', async t => {
  const { page } = await open(t);
  const card = await addressAnswer(page, '10009040', '正興里', '福興路118巷5號');
  const choices = card.locator('details').filter({ has: page.locator('summary', { hasText: '另有' }) });
  assert.equal(await choices.getAttribute('open'), null);
  assert.equal(await choices.locator('summary').innerText(), '另有 17 所學校可自由轉入');
  await choices.locator('summary').click();
  const text = await choices.innerText();
  assert.match(text, /華德福實驗高中（國中部）/);
  assert.doesNotMatch(text, /蔦松/);
  const response = await page.request.get(origin + '/announcements/yunlin-115-20260119.json');
  assert.ok(response.ok());
  const announcement = await response.json();
  assert.equal(announcement.optionalSchools.length, 17);
  for (const school of announcement.optionalSchools) {
    assert.ok(text.includes(school.label), school.label);
    assert.ok(text.includes(school.sourceText), school.sourceText);
  }
});

test('real source exclusion and Zhanghu primary announcement gap remain visible without guessed schools', async t => {
  const { page } = await open(t);
  await search(page, '古坑鄉荷苞厝58之3號');
  await page.getByRole('region', { name: '搜尋結果' }).getByText(/來源鄰別為 0/).waitFor();
  assert.match(await page.getByRole('region', { name: '搜尋結果' }).innerText(), /未收錄/);
  await page.goto(origin + '/#/r/10009070');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '樟湖村' });
  let count = 0;
  for (let n = 1; n <= 8; n++) {
    await page.getByLabel('鄰', { exact: true }).selectOption(String(n));
    const row = page.getByRole('table', { name: '學區里鄰一覽表' }).getByRole('row').filter({ has: page.getByRole('button', { name: `樟湖村第 ${n} 鄰`, exact: true }) });
    const cells = await row.getByRole('cell').allTextContents();
    assert.match(cells[3], /^公告未載明/);
    count += Number(cells[4]);
    await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
    assert.match(await page.getByRole('region', { name: '門牌答案', exact: true }).innerText(), /國小\s+待核對 · 公告未載明/);
  }
  assert.equal(count, 172);
});

test('390×844 real nationwide address query switches same-position registrations and survives reload', async t => {
  const { page, requests } = await open(t, '#/', { width: 390, height: 844 });
  await search(page, '斗六市太平路48號');
  await page.getByRole('link', { name: /中和里太平路48號/ }).click();
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  assert.match(await card.innerText(), /門牌登記：中和里第 8 鄰/);
  assert.match(await card.innerText(), /鎮西國小.*雲林國中/s);
  await card.getByRole('group', { name: '同點門牌候選' }).getByRole('button', { name: /四維里.*太平路48號/ }).click();
  await card.getByRole('group', { name: '門牌登記', exact: true }).filter({ hasText: '四維里' }).waitFor();
  assert.match(await card.innerText(), /鎮西國小.*斗六國中/s);
  const url = page.url();
  await page.reload();
  await card.getByRole('group', { name: '門牌登記', exact: true }).filter({ hasText: '四維里' }).waitFor();
  await card.getByRole('button', { name: '回到地圖', exact: true }).click();
  assert.equal(await card.isVisible(), false);
  assert.equal(page.url(), url);
  await page.getByRole('button', { name: /展開門牌答案：四維里/ }).click();
  assert.equal(await card.isVisible(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual([...new Set(packages(requests))], ['/regions/10009010.json']);
});

test('junior school deep link defaults to junior coloring and highlights Tianxin without a color parameter', async t => {
  const { page } = await open(t, '#/r/10009070?school=094516&layers=area');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.equal(await page.getByLabel('著色', { exact: true }).inputValue(), 'junior');
  assert.ok(!new URL(page.url()).hash.includes('color='));
  const amber = await page.getByLabel('區域地圖', { exact: true }).evaluate(el => {
    const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 240) < 2 && Math.abs(data[i + 1] - 179) < 2 && Math.abs(data[i + 2] - 35) < 2 && data[i + 3]) count++;
    return count;
  });
  assert.ok(amber > 100, 'Tianxin junior district is amber');
});

test('school deep link uses announcement school metadata without downloading search indexes', async t => {
  const { page, requests } = await open(t, '#/r/10009070?school=094516');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.deepEqual(requests.filter(path => /\/(schools|villages|addresses)\.json$/.test(path)), []);
});

test('pending single candidate keeps a neutral mobile district action', async t => {
  const { page } = await open(t, '#/r/10009040', { width: 390, height: 844 });
  await addressAnswer(page, '10009040', '正興里', '福興路103巷13號');
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  assert.equal(await answer.locator('.primary-action').innerText(), '看學區地圖');
  await answer.locator('.primary-action').click();
  assert.match(await answer.getByRole('group', { name: '選擇學校學區' }).innerText(), /待核對/);
});

test('regional address search discloses source exclusions without inventing an answer', async t => {
  const { page } = await open(t, '#/r/10009070?lens=address&q=' + encodeURIComponent('荷苞厝58之3號'));
  const list = page.getByLabel('門牌清單', { exact: true });
  await list.waitFor();
  assert.match(await list.innerText(), /來源鄰別為 0，未收錄/);
  assert.doesNotMatch(await list.innerText(), /查無已收錄的門牌/);
  assert.equal(await page.getByRole('region', { name: '門牌答案', exact: true }).count(), 0);
});

test('uncollected region URL explains county gaps without fetching a missing package', async t => {
  const { page, requests } = await open(t, '#/r/10017010');
  await page.getByRole('heading', { name: /中正區/ }).waitFor();
  assert.match(await page.locator('#app').innerText(), /尚未收錄.*門牌資料未公開/s);
  assert.match(await page.getByRole('link', { name: /基隆市.*總覽/ }).getAttribute('href'), /county=10017/);
  assert.deepEqual(packages(requests), []);
});

test('unknown region URL returns to overview with a version explanation', async t => {
  const { page, requests } = await open(t, '#/r/12345678');
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  assert.match(await page.locator('#app').innerText(), /連結中的項目在目前資料版本找不到/);
  assert.equal(new URL(page.url()).hash, '#/');
  assert.deepEqual(packages(requests), []);
});

test('selected school screen has no test-only loading or selection prose', async t => {
  const { page } = await open(t, '#/r/10009010?school=094516');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.doesNotMatch(await page.locator('#app').innerText(), /選定學校：|學校資料已載入/);
});

test('truncated address list consistently counts address keys', async t => {
  const { page } = await open(t, '#/r/10009010');
  const list = page.getByLabel('門牌清單', { exact: true });
  await list.waitFor();
  assert.match(await list.innerText(), /先顯示 100 個門牌鍵.*共 56,572 個門牌鍵/);
});

test('an explicit primary color overrides a junior school default across reload', async t => {
  const { page } = await open(t, '#/r/10009070?school=094516');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  await page.getByLabel('著色', { exact: true }).selectOption('primary');
  await page.waitForURL(/color=primary/);
  await page.reload();
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.equal(await page.getByLabel('著色', { exact: true }).inputValue(), 'primary');
});

test('registry-only school is rejected by the region summary without loading global school metadata', async t => {
  const { page, requests } = await open(t, '#/r/10009010?school=091308');
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.match(await page.locator('#app').innerText(), /連結中的項目在目前資料版本找不到/);
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  assert.deepEqual(requests.filter(path => /\/(schools|villages|addresses)\.json$/.test(path)), []);
  assert.equal(requests.filter(path => path.startsWith('/school-districts/')).length, 0);
});

test('selected school pin remains prominent and fitted for Zhendong and cross-town Yunlin junior', async t => {
  for (const [region, school] of [['10009010', '094602'], ['10009070', '094516']]) {
    const { page, requests } = await open(t, `#/r/${region}?school=${school}&layers=area,pins`);
    const canvas = page.getByLabel('區域地圖', { exact: true });
    await canvas.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const count = () => canvas.evaluate(el => {
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      let deep = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === 20 && pixels[i + 1] === 58 && pixels[i + 2] === 108 && pixels[i + 3] === 255) deep++;
      return deep;
    });
    const withPin = await count();
    await page.getByLabel('校址', { exact: true }).uncheck();
    const pinPixels = withPin - await count();
    assert.ok(pinPixels >= 150, `selected pin has a visible deep-blue body even outside the loaded region: ${pinPixels}`);
    const legend = page.getByRole('group', { name: '資料等級圖例', exact: true });
    assert.match(await legend.innerText(), /選定學校校址/);
    assert.match(await legend.innerText(), /官方里界.*門牌登記.*推估鄰界，非官方界線/s);
    assert.deepEqual(packages(requests), [`/regions/${region}.json`], 'cross-town pin requires no second region package');
  }
});

test('selected Zhendong district retains neutral context and an amber estimated-range outline', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&layers=area');
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  const pixels = await canvas.evaluate(el => {
    const p = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let gray = 0, outline = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] > 15 && p[i + 3] < 110 && Math.abs(p[i] - p[i + 1]) <= 1 && Math.abs(p[i + 1] - p[i + 2]) <= 1) gray++;
      if (p[i] === 240 && p[i + 1] === 179 && p[i + 2] === 35 && p[i + 3] === 255) outline++;
    }
    return { gray, outline };
  });
  assert.ok(pixels.gray > 3000, `outside district is painted in translucent neutral gray: ${JSON.stringify(pixels)}`);
  assert.ok(pixels.outline > 500, 'selected range has a solid amber outline in addition to translucent fill');
  const legend = page.getByRole('group', { name: '資料等級圖例', exact: true });
  const muted = legend.getByText('學區外（淡化）', { exact: true });
  assert.equal(await muted.evaluate(el => getComputedStyle(el, '::before').backgroundColor), 'rgb(150, 150, 150)');
  assert.match(await legend.innerText(), /選定學區外框（非官方界線）/);
});

test('selected district labels have white halos, avoid overlap, and reveal neighborhoods only at 4 metres per CSS pixel or closer', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&layers=area,pins');
  // Observe the browser's public Canvas text operations, then check the rendered
  // pixels in their bounding boxes. No application functions or state are read.
  await page.addInitScript(() => {
    window.canvasLabels = [];
    window.canvasStrokes = [];
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function(...args) {
      if (this.canvas.getAttribute('aria-label') === '區域地圖') {
        const m = this.getTransform(), ratio = this.canvas.getBoundingClientRect().width / this.canvas.width;
        window.canvasStrokes.push({ dash: this.getLineDash().length, color: this.strokeStyle, width: this.lineWidth * Math.abs(m.a) * ratio });
        if (m.d < 0) window.mapMetresPerPixel = 1 / Math.abs(m.a) / ratio;
      }
      return stroke.apply(this, args);
    };
    const fill = CanvasRenderingContext2D.prototype.fillText;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function(...args) {
      if (this.canvas.getAttribute('aria-label') === '區域地圖') { window.canvasLabels = []; window.canvasStrokes = []; }
      return clear.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...args) {
      if (this.canvas.getAttribute('aria-label') === '區域地圖') {
        const transform = this.getTransform();
        const w = this.measureText(text).width;
        window.canvasLabels.push({ text, x: x * transform.a + transform.e - (this.textAlign === 'center' ? w / 2 : 0), y: y * transform.d + transform.f, width: w, font: this.font });
      }
      return fill.call(this, text, x, y, ...args);
    };
  });
  await page.reload();
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: '縮小', exact: true }).click();
  assert.ok(await page.evaluate(() => window.mapMetresPerPixel > 4));
  assert.equal(await page.evaluate(() => window.canvasStrokes.filter(s => s.dash).length), 0);
  const widths = await page.evaluate(() => window.canvasStrokes.filter(s => s.color === '#143a6c').map(s => s.width));
  assert.ok(widths.some(w => Math.abs(w - 2.25) < 0.01));
  assert.ok(widths.some(w => Math.abs(w - 1.25) < 0.01));
  let labels = await page.evaluate(() => window.canvasLabels);
  assert.ok(labels.some(l => /里$/.test(l.text)), 'official village names remain present');
  assert.equal(labels.filter(l => /^\d+ 鄰$/.test(l.text)).length, 0, 'wide view hides neighborhood labels');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '放大', exact: true }).click();
  assert.ok(await page.evaluate(() => window.mapMetresPerPixel <= 4));
  assert.ok(await page.evaluate(() => window.canvasStrokes.some(s => s.dash)));
  labels = await page.evaluate(() => window.canvasLabels);
  assert.ok(labels.some(l => /^\d+ 鄰$/.test(l.text)), 'close view reveals neighborhood numbers');
  const names = labels.filter(l => /里$|^\d+ 鄰$/.test(l.text));
  for (let i = 0; i < names.length; i++) for (const b of names.slice(i + 1)) {
    const a = names[i];
    assert.ok(a.x + a.width + 3 <= b.x || b.x + b.width + 3 <= a.x || Math.abs(a.y - b.y) >= 17, `${a.text} overlaps ${b.text}`);
  }
  const visiblePixels = await canvas.evaluate((el, names) => names.map(label => {
    const x = Math.max(0, Math.floor(label.x - 2)), y = Math.max(0, Math.floor(label.y - 15));
    const p = el.getContext('2d').getImageData(x, y, Math.min(el.width - x, Math.ceil(label.width + 4)), 20).data;
    let white = 0, ink = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i] > 240 && p[i + 1] > 240 && p[i + 2] > 240 && p[i + 3] > 200) white++;
      if (p[i] < 35 && p[i + 1] < 80 && p[i + 2] < 130 && p[i + 3] > 200) ink++;
    }
    return { white, ink };
  }), names);
  assert.ok(visiblePixels.every(p => p.white > 10 && p.ink > 5), 'labels contain both readable dark text and white halos');
  assert.equal(labels.at(-1).text, '鎮東國小', 'selected pin label is painted above every other label');
});


test('selected district keeps outside registration and audit marks neutral while gestures defer paint', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&layers=dots,marks');
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: '放大', exact: true }).click();
  const colors = await canvas.evaluate(el => {
    const p = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let gray = 0, blue = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (Math.abs(p[i] - 150) < 3 && Math.abs(p[i + 1] - 150) < 3 && Math.abs(p[i + 2] - 150) < 3 && p[i + 3] > 30 && p[i + 3] < 110) gray++;
      if (p[i] === 28 && p[i + 1] === 78 && p[i + 2] === 143 && p[i + 3] === 255) blue++;
    }
    return { gray, blue };
  });
  assert.ok(colors.gray > 100 && colors.blue > 100, JSON.stringify(colors));
  await page.evaluate(() => performance.clearMeasures('region-map:paint'));
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width / 2 + i * 2, box.y + box.height / 2 + i);
  assert.equal(await page.evaluate(() => performance.getEntriesByName('region-map:paint').length), 0);
  await page.mouse.up();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => performance.getEntriesByName('region-map:paint').length), 1);
});

test('mobile cross-town school fit leaves room above the complete pin', async t => {
  const { page } = await open(t, '#/r/10009070?school=094516&layers=area,pins', { width: 390, height: 844 });
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const pin = await canvas.evaluate(el => {
    const image = el.getContext('2d').getImageData(280, 0, 300, 150);
    let minY = Infinity, pixels = 0;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4, p = image.data;
      if (p[i] === 20 && p[i + 1] === 58 && p[i + 2] === 108 && p[i + 3] === 255) { minY = Math.min(minY, y); pixels++; }
    }
    return { minY, pixels };
  });
  assert.ok(pin.pixels > 180 && pin.minY > 6, `complete cross-town pin has top padding: ${JSON.stringify(pin)}`);
});
