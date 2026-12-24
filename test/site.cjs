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
async function open(t, hash = '#/', intercept, initScript) {
  const page = await browser.newPage({ timezoneId: 'Asia/Taipei' });
  page.setDefaultTimeout(10000);
  t.after(() => page.close());
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.origin !== origin) return route.abort();
    if (intercept && await intercept(route, url)) return;
    await route.continue();
  });
  if (initScript) await page.addInitScript(initScript);
  await page.goto(origin + '/' + hash);
  return { page, requests };
}
async function chooseLens(page, name) {
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.waitFor();
  if (await tab.getAttribute('aria-selected') === 'false') await tab.click();
  await page.getByRole('tabpanel', { name, exact: true }).waitFor();
}

async function openDisclosure(page, title) {
  const summary = page.locator('summary').filter({ hasText: new RegExp(`^${title}$`) });
  await summary.waitFor();
  if (!await summary.evaluate(node => node.closest('details').open)) await summary.click();
}

async function openSchoolChooser(page) {
  const change = page.getByRole('button', { name: '更換學校', exact: true });
  if (await change.isVisible() && await change.getAttribute('aria-expanded') === 'false') await change.click();
}

async function openLedger(page) {
  const toggle = page.getByRole('region', { name: '里鄰明細', exact: true })
    .getByRole('button', { name: /^學區里鄰一覽表.*共/ });
  await toggle.waitFor();
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  const table = page.getByRole('table', { name: '學區里鄰一覽表' });
  await table.waitFor();
  return table;
}

async function enterOverviewRegion(page, keyboard = false) {
  for (const node of [page.getByRole('table', { name: '各縣市收錄狀態' }).getByRole('button', { name: '雲林縣', exact: true }),
    page.getByRole('region', { name: '雲林縣鄉鎮市區' }).getByRole('link', { name: '斗六市', exact: true })]) {
    if (keyboard) { await node.focus(); await page.keyboard.press('Enter'); }
    else await node.click();
  }
}
test('HTTP overview loads only overview assets within the 500 KB gzip budget', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const paths = [...new Set(requests.map(url => new URL(url).pathname))].filter(path => !path.endsWith('.woff2'));
  assert.ok(paths.includes('/coverage.json'));
  assert.ok(paths.includes('/boundaries/counties.json'));
  assert.ok(paths.includes('/boundaries/regions.json'));
  assert.equal(paths.filter(p => /\/regions\/|\/schools.json|\/villages.json|\/addresses.json/.test(p)).length, 0);
  const bytes = paths.reduce((sum, p) => sum + zlib.gzipSync(fs.readFileSync('dist' + (p === '/' ? '/index.html' : p)), { level: 9 }).length, 0);
  assert.ok(bytes <= 500000, `${bytes} gzip bytes`);
  t.diagnostic(`Overview: ${paths.length} assets, ${bytes} gzip bytes`);
  assert.equal(new URL(page.url()).hash, '#/');
});
test('overview opens the bundled source and license notices as UTF-8 text', async t => {
  const { page } = await open(t);
  const link = page.getByRole('link', { name: '資料來源與授權', exact: true });
  const [popup, response] = await Promise.all([
    page.waitForEvent('popup'),
    page.context().waitForEvent('response', response => response.url() === origin + '/notices.txt'),
    link.click(),
  ]);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['content-type'], 'text/plain; charset=utf-8');
  assert.match(await popup.locator('body').innerText(), /學區里 SchoolLi 資料來源、授權與隱私/);
});

test('a finishing overview render cannot overwrite a newer hash before hashchange runs', async t => {
  const { page } = await open(t, '#/', undefined, () => {
    const overviewFiles = new Set(['/coverage.json', '/boundaries/counties.json', '/boundaries/regions.json']);
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (overviewFiles.delete(new URL(this.url).pathname) && !overviewFiles.size)
        location.hash = '#/r/10009010?lens=area&v=10009010039';
      return data;
    };
  });
  const villages = page.getByRole('region', { name: '區域村里' });
  await villages.getByRole('button', { name: '文化里', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010?lens=area&v=10009010039');
});

test('direct region URL shows its name and source versions; search URL restores the query', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /115 學年度.*2026-01-19/s);
  assert.match(await page.locator('main').innerText(), /門牌資料.*2026-09-01/);
  assert.equal(await page.getByRole('tab', { name: '找學校', exact: true }).getAttribute('aria-selected'), 'true');
  await page.goto(origin + '/#/search?q=文化');
  await page.getByRole('heading', { name: '全國搜尋', exact: true }).waitFor();
  assert.equal(await page.getByRole('searchbox').inputValue(), '文化');
});
test('search assets load on first focus only, and selecting a school loads only its county index', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  await page.getByRole('searchbox').focus();
  await page.getByText('搜尋已就緒', { exact: true }).waitFor();
  for (const file of ['schools.json', 'villages.json', 'addresses.json']) assert.equal(requests.filter(url => url.endsWith('/' + file)).length, 1);
  assert.equal(requests.filter(url => url.includes('/school-districts/')).length, 0);
  await enterOverviewRegion(page);
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  await page.getByLabel('篩選學校').fill('鎮東國小');
  await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '鎮東國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡', exact: true }).waitFor();
  assert.equal(requests.filter(url => url.includes('/school-districts/')).length, 1);
  assert.ok(requests.some(url => url.endsWith('/school-districts/10009.json')));
  assert.equal(requests.filter(url => url.includes('/regions/')).length, 1);
});
test('failed region load has progress, reason and retry; cached region remains usable offline', async t => {
  let fail = true;
  const { page, requests } = await open(t, '#/r/10009010', async (route, url) => {
    if (url.pathname === '/regions/10009010.json' && fail) { await route.fulfill({ status: 503, body: 'Unavailable' }); return true; }
  });
  await page.getByRole('alert').filter({ hasText: 'HTTP 503' }).waitFor();
  fail = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  await page.getByRole('link', { name: '全國總覽', exact: true }).click();
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  await page.context().setOffline(true);
  await enterOverviewRegion(page);
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(requests.filter(url => url.endsWith('/regions/10009010.json')).length, 2);
});
test('search index failure can retry, and incompatible index formats request an update', async t => {
  let bad = true;
  const { page } = await open(t, '#/', async (route, url) => {
    if (url.pathname === '/addresses.json' && bad) { await route.fulfill({ json: { formatVersion: 999 } }); return true; }
  });
  await page.getByRole('searchbox').focus();
  await page.getByRole('alert').filter({ hasText: '資料格式版本不相容' }).waitFor();
  assert.match(await page.getByRole('alert').innerText(), /請更新/);
  bad = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByText('搜尋已就緒', { exact: true }).waitFor();
});
test('back during a different region load discards the older response', async t => {
  let release, requested;
  const pending = new Promise(resolve => { requested = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'site-race-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fixture = await require('./site-indexes/fixtures.cjs').prepare(dir);
  const region = JSON.parse(fs.readFileSync(fixture.regions[1].packagePath));
  const summary = { formatVersion: 1, announcement: fixture.fixture.rules.announcement };
  const { page } = await open(t, '#/r/10009010', async (route, url) => {
    if (url.pathname === '/coverage.json') { const coverage = JSON.parse(fs.readFileSync('dist/coverage.json')); coverage.regions.push({ code: '99000020', countyCode: '99000', name: '合成乙', status: 'collected' }); await route.fulfill({ json: coverage }); return true; }
    if (url.pathname === '/regions/99000020.json') { requested(); await gate; await route.fulfill({ json: region }); return true; }
    if (url.pathname === `/announcements/${summary.announcement.id}.json`) { await route.fulfill({ json: summary }); return true; }
  });
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  await page.evaluate(() => { location.hash = '/r/99000020'; });
  await pending;
  await page.getByRole('status').filter({ hasText: '載入中' }).waitFor();
  await page.getByRole('progressbar').waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  const response = page.waitForResponse(url => url.url().endsWith('/regions/99000020.json'));
  release();
  await response;
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByRole('heading', { level: 2 }).innerText(), '斗六市');
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
});
test('academic-year expiration switches at local August 1, not calendar New Year', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.clock.install({ time: new Date('2027-07-31T23:59:00+08:00') });
  await page.reload();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await page.getByText(/公告學年度已過期/).count(), 0);
  await page.clock.setSystemTime(new Date('2027-08-01T00:00:00+08:00'));
  await page.reload();
  await page.getByText(/公告學年度已過期/).waitFor();
  await page.clock.setSystemTime(new Date('2027-01-01T00:00:00+08:00'));
  await page.reload();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await page.getByText(/公告學年度已過期/).count(), 0);
});
test('missing and foreign region keys reset to region defaults; changed generation warns', async t => {
  const { page } = await open(t, '#/r/10009010?v=99000010001&n=1&lens=area&gen=old');
  await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).waitFor();
  await page.getByText('資料已更新，結果可能不同', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  assert.equal(await page.getByRole('tab', { name: '找學校', exact: true }).getAttribute('aria-selected'), 'true');
  const region = JSON.parse(fs.readFileSync('dist/regions/10009010.json'));
  const village = Object.values(region.villages).find(v => v.name === '文化里');
  for (const query of [`v=${village.code}&n=999`, 'site=300100_2700100~99000010001~1', `focus=${village.code}:999`, 'addr=不存在', 'school=999999', 'focus=__proto__:1', 'lens=unknown', 'layers=unknown']) {
    await page.goto(origin + '/#/r/10009010?' + query);
    await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, '#/r/10009010');
  }
  await page.goto(origin + '/#/r/10009010?gen=old');
  await page.getByText('資料已更新，結果可能不同', { exact: true }).waitFor();
  assert.equal(await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).count(), 0);
});
test('navigation adds history while view preferences replace it, and defaults stay out of URLs', async t => {
  const { page } = await open(t, '#/r/10009010?lens=school&color=primary&ledger=primary&audit=0');
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  const count = await page.evaluate(() => history.length);
  await page.getByRole('tab', { name: '看村里', exact: true }).click();
  await page.waitForURL(/lens=area/);
  assert.equal(await page.evaluate(() => history.length), count + 1);
  await openDisclosure(page, '圖層與圖例');
  await page.getByLabel('著色').selectOption('junior');
  await page.waitForURL(/color=junior/);
  await openLedger(page);
  await page.getByLabel('一覽表學級').selectOption('junior');
  await page.waitForURL(/ledger=junior/);
  await openDisclosure(page, '圖層與圖例');
  await page.getByLabel('門牌點').uncheck();
  await page.waitForURL(/layers=/);
  assert.equal(await page.evaluate(() => history.length), count + 1);
  await page.goBack();
  await page.getByRole('tab', { name: '找學校', exact: true, selected: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  await page.goForward();
  await page.getByRole('tab', { name: '看村里', exact: true, selected: true }).waitFor();
  await openDisclosure(page, '圖層與圖例');
  assert.equal(await page.getByLabel('著色').inputValue(), 'junior');
  assert.equal(await page.getByLabel('門牌點').isChecked(), false);
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '文化里' });
  await page.waitForURL(/v=10009010/);
  await openDisclosure(page, '進階條件');
  await page.getByLabel('鄰', { exact: true }).selectOption('1');
  await page.waitForURL(/n=1/);
  assert.equal(await page.evaluate(() => history.length), count + 3);
  await chooseLens(page, '核對');
  await openDisclosure(page, '進階條件');
  await page.getByLabel('核對篩選').selectOption('2');
  await page.waitForURL(/audit=2/);
  assert.equal(await page.evaluate(() => history.length), count + 4);
  await page.getByRole('link', { name: '全國總覽', exact: true }).click();
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  const overviewCount = await page.evaluate(() => history.length);
  await page.getByLabel('收錄狀態', { exact: true }).selectOption('collected');
  await page.waitForURL(/status=collected/);
  await page.getByLabel('排序', { exact: true }).selectOption('name');
  await page.waitForURL(/sort=name/);
  assert.equal(await page.evaluate(() => history.length), overviewCount);
  await page.getByRole('searchbox').fill('文化里');
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await page.getByRole('heading', { name: '全國搜尋', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => history.length), overviewCount + 1);
  await page.reload();
  await page.getByRole('heading', { name: '全國搜尋', exact: true }).waitFor();
  assert.equal(await page.getByRole('searchbox').inputValue(), '文化里');
});
test('regional school filtering is local and Enter does not select a school or fetch global indexes', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  await page.getByLabel('篩選學校').fill('鎮東國小');
  await page.getByLabel('篩選學校').press('Enter');
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  await page.getByRole('tab', { name: '看村里', exact: true }).click();
  await page.getByRole('tab', { name: '看村里', exact: true, selected: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010?lens=area');
  assert.equal(requests.filter(url => /\/(schools|villages|addresses)\.json$/.test(url)).length, 0);
});
test('valid address and focus links stay in their region, and regional query text round-trips', async t => {
  const region = JSON.parse(fs.readFileSync('dist/regions/10009010.json'));
  const village = Object.values(region.villages).find(v => v.name === '文化里');
  const site = Object.values(region.positions).flatMap(p => Object.keys(p.registrations)).find(key => key.includes('~' + village.code + '~1'));
  const registration = region.positions[site.split('~')[0]].registrations[site];
  const address = Object.keys(registration.addresses)[0].slice(site.length + 1);
  const params = new URLSearchParams({ lens: 'address', q: '文化里?門牌', v: village.code, n: '1', site, addr: address, focus: village.code + ':1,2', gen: region.generation });
  const { page } = await open(t, '#/r/10009010?' + params);
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await page.getByLabel('區域內搜尋').inputValue(), '文化里?門牌');
  const actual = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  for (const [key, value] of params) assert.equal(actual.get(key), value, key);
  assert.equal(await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).count(), 0);
  await page.getByLabel('區域內搜尋').fill('太平路48號');
  await page.getByRole('button', { name: '搜尋區域', exact: true }).click();
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('q') === '太平路48號');
  await page.reload();
  assert.equal(await page.getByLabel('區域內搜尋').inputValue(), '太平路48號');
});
test('incompatible region format is explained and retried without caching the bad response', async t => {
  let bad = true;
  const { page } = await open(t, '#/r/10009010', async (route, url) => {
    if (url.pathname === '/regions/10009010.json' && bad) { await route.fulfill({ json: { formatVersion: 77 } }); return true; }
  });
  await page.getByRole('alert').filter({ hasText: '資料格式版本不相容' }).waitFor();
  bad = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
});
test('malformed or mismatched region payload reports a data error instead of rendering a different region', async t => {
  const other = JSON.parse(fs.readFileSync('dist/regions/10009010.json'));
  other.region.code = '99000020';
  const { page } = await open(t, '#/r/10009010', async (route, url) => {
    if (url.pathname === '/regions/10009010.json') { await route.fulfill({ json: other }); return true; }
  });
  await page.getByRole('alert').filter({ hasText: '資料內容不符' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '斗六市', exact: true }).count(), 0);
});

test('region lists registered addresses and restores a specific same-position candidate', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  await page.getByText('2 筆門牌 · 1 個位置', { exact: true }).waitFor();
  await page.getByRole('button', { name: '中和里 太平路48號', exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案' });
  assert.match(await card.innerText(), /門牌登記：中和里第 8 鄰/);
  assert.match(await card.innerText(), /鎮西國小/);
  assert.match(await card.innerText(), /雲林國中/);
  assert.ok(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('addr'));
  await page.reload();
  await card.waitFor();
  assert.match(await card.innerText(), /門牌登記：中和里第 8 鄰/);
});

test('region school list is usable before search and selected school filters source records', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  const schools = page.getByRole('region', { name: '區域學校' });
  await schools.getByRole('button', { name: '鎮東國小', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/(schools|villages|addresses)\.json$/.test(url)).length, 0);
  await schools.getByRole('button', { name: '鎮東國小', exact: true }).click();
  await page.getByText('7,088 筆門牌 · 5,246 個位置', { exact: true }).waitFor();
  const card = page.getByRole('region', { name: '學校卡' });
  assert.match(await card.innerText(), /文化路205號/);
  assert.match(await card.innerText(), /屬於 7,088.*待核對 0/s);
  assert.match(await card.innerText(), /\n公告範圍完整\n/);
  await page.getByRole('button', { name: '移除條件：鎮東國小學區', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
});

test('village and audit filters keep Douliu counts, conditional answers and other choices visible', async t => {
  const { page } = await open(t, '#/r/10009010');
  await chooseLens(page, '查門牌');
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '文化里' });
  await page.getByText(/1,269 筆門牌/).waitFor();
  await openDisclosure(page, '進階條件');
  const villageFilters = page.getByRole('combobox', { name: '村里', exact: true });
  await villageFilters.waitFor();
  const options = await villageFilters.locator('option').evaluateAll(nodes => nodes.map(n => n.value).filter(Boolean));
  assert.equal(options.length, 40);
  for (const code of options) {
    await openDisclosure(page, '進階條件');
    await page.getByRole('combobox', { name: '村里', exact: true }).selectOption(code);
    await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().waitFor();
  }
  await page.goto(origin + '/#/r/10009010');
  await chooseLens(page, '核對');
  const audit = page.getByRole('region', { name: '核對清單', exact: true });
  await audit.getByRole('button', { name: '同座標登記不同里鄰：52 個位置', exact: true }).click();
  await page.getByText(/筆門牌 · 52 個位置$/).waitFor();
  await audit.getByRole('button', { name: '登記里界外：987 個位置', exact: true }).click();
  await page.getByText(/筆門牌 · 987 個位置$/).waitFor();
  await page.goto(origin + '/#/r/10009010');
  await chooseLens(page, '查門牌');
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '社口里' });
  await openDisclosure(page, '進階條件');
  await page.getByLabel('鄰', { exact: true }).selectOption('12');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  const card = page.getByRole('region', { name: '門牌答案' });
  assert.match(await card.innerText(), /永昌東街以北/);
  assert.match(await card.innerText(), /永昌東街以南/);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-09-01/s);
  const optional = card.locator('details').filter({ has: page.locator('summary', { hasText: '另有' }) });
  assert.match(await optional.locator('summary').innerText(), /另有 \d+ 所學校可自由轉入/);
  assert.equal(await optional.getAttribute('open'), null);
  await optional.locator('summary').click();
  assert.match(await optional.innerText(), /實驗教育/);
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '三光里' });
  await openDisclosure(page, '進階條件');
  await page.getByLabel('鄰', { exact: true }).selectOption('6');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  assert.match(await card.innerText(), /重光國小/);
});

async function syntheticAssets(t, mutate = () => {}, transform = value => value, selectRegions = regions => regions) {
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'region-browser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = await require('./site-indexes/fixtures.cjs').prepare(dir, mutate);
  const outputDir = path.join(dir, 'site');
  await require('../scripts/build-site-indexes.cjs').runBuild({
    regions: selectRegions(f.regions), rulesPaths: [f.rulesPath], outputDir,
    schoolDirectoryPath: f.schoolDirectoryPath, schoolDirectorySha256: f.schoolDirectorySha256,
    allowSynthetic: true, administrationExtraPath: 'test/fixtures/administration-extra.json',
  });
  for (const region of f.regions) {
    const data = JSON.parse(fs.readFileSync(region.packagePath));
    fs.mkdirSync(path.join(outputDir, 'regions'), { recursive: true });
    fs.copyFileSync(region.packagePath, path.join(outputDir, 'regions', data.region.code + '.json'));
  }
  return async (route, url) => {
    const file = path.join(outputDir, url.pathname.slice(1));
    if (url.pathname.endsWith('.json') && fs.existsSync(file)) { await route.fulfill({ json: transform(JSON.parse(fs.readFileSync(file)), url.pathname) }); return true; }
  };
}
test('cross-region school ledger preserves conditional counts and directly locates a row on the combined map', async t => {
  const intercept = await syntheticAssets(t);
  const { page, requests } = await open(t, '#/r/99000010?school=990001', intercept);
  const ledger = await openLedger(page);
  const row = ledger.getByRole('row').filter({ hasText: '村里B' });
  assert.match(await row.innerText(), /4.*2.*1/s);
  const card = page.getByRole('region', { name: '學校卡' });
  assert.match(await card.innerText(), /屬於 6 筆.*待核對 1 筆/s);
  await card.getByText('公告說明', { exact: true }).click();
  assert.match(await card.innerText(), /村里B/);
  assert.equal(requests.filter(url => url.includes('/regions/99000020.json')).length, 1);
  await row.getByRole('button', { name: /村里B第 1 鄰/ }).click();
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('focus') === '99000020001:1');
  assert.match(page.url(), /r\/99000010/);
  await page.getByRole('group', { name: '學區顯示範圍' }).getByRole('button', { name: '乙', exact: true }).click();
  await chooseLens(page, '查門牌');
  await page.getByText('3 筆門牌 · 2 個位置', { exact: true }).waitFor();
  const addresses = page.getByLabel('門牌清單', { exact: true });
  await addresses.waitFor();
  assert.equal(await addresses.getByRole('button', { name: /太平路2號/ }).count(), 0);
  assert.match(await page.getByLabel('門牌清單', { exact: true }).innerText(), /太平路1號.*太平路3號/s);
});

function conditionalRegion(f) {
  f.a.addresses = f.b.addresses.map((row, i) => ({ ...row, regionCode: '9900001', village: i === 0 ? '別名A' : '村里A' }));
  f.a.addresses.push({ ...f.a.addresses[2], sourceRow: 8, number: '4號', x: '300300' });
  const [primary, other, junior] = f.rules.entries;
  primary.statements = primary.statements.filter(s => s.id !== 'a');
  primary.statements.push(...primary.statements.map(s => ({ ...structuredClone(s), id: 'a-' + s.id, scope: { kind: 'region', regionCode: '99000010' } })));
  other.statements.push({ ...structuredClone(other.statements[0]), id: 'a-two', scope: { kind: 'region', regionCode: '99000010' } });
  junior.statements.find(s => s.id === 'j-a').condition = { kind: 'student', gender: 'male' };
  f.schools.push({ ...f.schools[2], code: '990004', name: '合成女生國中' });
  f.rules.entries.push({ rowId: 'J2', schoolCode: '990004', level: 'junior', regionCode: '99000020', notes: [], omitted: [], statements: [{ ...structuredClone(junior.statements[0]), id: 'j-female', schools: ['990004'], label: '合成女生國中', condition: { kind: 'student', gender: 'female' } }] });
}
test('conditional address results and CSV preserve gender, unknown branches, originals and source references', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?lens=address', intercept);
  await openDisclosure(page, '瀏覽本區門牌');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案' });
  await card.getByText('國小公告原文', { exact: true }).click();
  assert.match(await card.innerText(), /來源 b-two/);
  assert.doesNotMatch(await card.innerText(), /來源 b-one|來源 b-three/);
  assert.match(await card.innerText(), /男生.*女生/s);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路4號', exact: true }).click();
  assert.match(await card.innerText(), /公告未載明/);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路3號', exact: true }).click();
  await card.getByText('國小公告原文', { exact: true }).click();
  assert.match(await card.innerText(), /待核對.*太平路路側.*來源 b-three/s);
  await openLedger(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載全部里鄰 CSV', exact: true }).click()]);
  const bytes = fs.readFileSync(await download.path());
  assert.deepEqual([...bytes.subarray(0, 3)], [239, 187, 191]);
  const csv = bytes.subarray(3).toString();
  assert.match(csv, /區域代碼.*公告版本.*國小條件.*國小公告原文.*國小來源參照.*國中條件.*國中公告原文.*國中來源參照/);
  assert.match(csv, /99000010/);
  assert.match(csv, /男生.*女生/);
  assert.match(csv, /來源 b-three/);
  assert.match(csv, /synthetic-115.*P1/);
  assert.equal(csv.trim().split('\r\n').length, 2);
  await page.goto(origin + '/#/r/99000010?school=990001&scope=99000010');
  await chooseLens(page, '查門牌');
  await page.getByText('3 筆門牌 · 2 個位置', { exact: true }).waitFor();
  const addresses = page.getByLabel('門牌清單', { exact: true });
  await addresses.waitFor();
  assert.equal(await addresses.getByRole('button', { name: /太平路2號/ }).count(), 0);
});

test('offline map selects visible address points, respects hidden layers, and restores neighborhood focus', async t => {
  const { page, requests } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  const map = page.getByLabel('區域地圖', { exact: true });
  await map.waitFor();
  await page.getByText(/TGOS.*離線圖層/).waitFor();
  assert.ok(requests.some(url => url.includes('api.tgos.tw')));
  const box = await map.boundingBox();
  await map.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const candidates = page.getByRole('group', { name: '同點門牌候選' });
  await candidates.getByRole('button', { name: /中和里.*太平路48號/ }).click();
  assert.match(await page.getByRole('region', { name: '門牌答案' }).innerText(), /門牌登記：中和里第 8 鄰/);
  await openDisclosure(page, '圖層與圖例');
  await page.getByLabel('門牌點', { exact: true }).uncheck();
  await page.getByLabel('核對標記', { exact: true }).uncheck();
  await page.getByText('圖層與圖例', { exact: true }).click();
  await map.click({ position: { x: box.width / 2, y: box.height / 2 } });
  assert.equal(await page.getByRole('region', { name: '門牌答案' }).count(), 0);
  await page.goto(origin + '/#/r/10009010?focus=10009010031:1,2');
  await page.getByRole('region', { name: '選取資訊' }).waitFor();
  const selection = page.getByRole('region', { name: '選取資訊', exact: true });
  assert.match(await selection.innerText(), /推估鄰別.*1、2 鄰/);
  const neighborhood = selection.getByRole('combobox', { name: '查看鄰別公告', exact: true });
  for (const number of ['1', '2']) {
    await neighborhood.selectOption(number);
    await selection.getByRole('heading', { name: `${number} 鄰 國小`, exact: true }).waitFor();
    await selection.getByRole('heading', { name: `${number} 鄰 國中`, exact: true }).waitFor();
  }
  await selection.getByRole('button', { name: /查看.*學區/ }).first().click();
  assert.ok(new URL(page.url()).hash.includes('school='));
});

test('audit lists address-pending records and school cards preserve notes, branch and site states', async t => {
  const intercept = await syntheticAssets(t, f => {
    conditionalRegion(f);
    f.rules.entries[0].branchName = '甲分校';
    f.rules.entries[0].notes.push({ tags: ['總量管制'], sourceText: '合成招生總量限制', page: 1 });
  }, (payload, path) => {
    if (path.startsWith('/announcements/')) {
      const school = payload.schools.find(s => s.code === '990001');
      school.site = null;
      school.siteStatus = { status: 'unmatched', label: '校址未對應', reason: '名錄地址無門牌符合' };
      delete school.campuses;
    }
    return payload;
  });
  const { page } = await open(t, '#/r/99000010?lens=audit', intercept);
  const audit = page.getByRole('region', { name: '核對清單' });
  await audit.waitFor();
  assert.match(await audit.innerText(), /依門牌判定落入待核對：國小 2 筆/);
  await chooseLens(page, '找學校');
  await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '合成甲國小', exact: true }).click();
  const card = page.getByRole('region', { name: '學校卡' });
  await card.locator('.school-campus-details > summary').press('Enter');
  assert.match(await card.innerText(), /校址未對應.*名錄地址無門牌符合/s);
  assert.match(await card.innerText(), /甲分校/);
  await card.getByText('公告說明', { exact: true }).click();
  assert.match(await card.innerText(), /總量管制.*合成招生總量限制/s);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-12-11/s);
});

test('reviewed campuses have separate locations and evidence while sharing the school district', async t => {
  const { reviewedSchoolFixture } = require('./fixtures/campus-review.cjs');
  const sample = reviewedSchoolFixture();
  const [, east, west] = sample.campuses;
  east.evidence.push({
    url: 'javascript:alert(1)', date: '2026-12-13', quote: '<img src=x onerror=alert(1)>',
  });
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/schools.json' || path.startsWith('/announcements/')) {
      const school = payload.schools.find(item => item.code === sample.code);
      Object.assign(school, sample);
    }
    return payload;
  });
  const { page } = await open(t, '#/r/99000010?school=990001', intercept);
  const card = page.getByRole('region', { name: '學校卡' });
  const ledger = page.getByRole('table', { name: '學區里鄰一覽表' });
  const canvas = page.getByLabel('區域地圖', { exact: true });
  const legend = page.getByRole('group', { name: '地圖符號', exact: true });
  const summary = card.locator('.school-campus-details > summary');
  const csv = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.getByRole('button', { name: '下載 CSV', exact: true }).click(),
    ]);
    return fs.readFileSync(await download.path());
  };
  await summary.waitFor();
  assert.match(await summary.innerText(), /本校.*校址已核對/);
  await openDisclosure(page, '圖層與圖例');
  assert.match(await legend.innerText(), /選定學校校址.*本校.*校址已核對/);
  assert.match(await legend.innerText(), /分校校址（菱形）/);
  await openLedger(page);
  const rows = await ledger.textContent();
  const initialCsv = await csv();
  await summary.press('Enter');
  assert.match(await card.innerText(), /門牌登記.*合成里第 1 鄰.*點位所在村里.*甲區合成里/s);
  assert.match(await card.innerText(), /覆核來源.*2026-12-13.*東分校 合成路2號/s);
  assert.match(await card.innerText(), /西分校.*位置待確認.*分校缺少獨立定位證據/s);
  assert.equal(await card.getByRole('button', { name: '定位西分校' }).count(), 0);
  assert.equal(await card.locator('a[href^="javascript:"], img[src=x]').count(), 0);
  assert.match(await card.innerText(), /<img src=x onerror=alert\(1\)>/);
  const eastButton = card.getByRole('button', { name: '定位東分校', exact: true });
  await eastButton.focus();
  await eastButton.press('Enter');
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('campus') === east.id);
  await summary.filter({ hasText: '東分校' }).waitFor();
  assert.equal(await eastButton.getAttribute('aria-pressed'), 'true');
  assert.equal(await eastButton.evaluate(button => button === document.activeElement), true);
  await openDisclosure(page, '圖層與圖例');
  assert.match(await legend.innerText(), /分校.*東分校.*校址已核對/);
  assert.equal(await canvas.evaluate(el => {
    const scale = el.width / el.clientWidth;
    const color = el.getContext('2d').getImageData(el.width / 2, el.height / 2 - 9 * scale, 1, 1).data;
    return [...color].join(',');
  }), '20,58,108,255');
  await page.evaluate(() => document.fonts.ready);
  await page.getByText('圖層與圖例', { exact: true }).click();
  const beforePan = await canvas.evaluate(el => el.toDataURL());
  await canvas.scrollIntoViewIfNeeded();
  const canvasBox = await canvas.boundingBox();
  await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width / 2 + 60, canvasBox.y + canvasBox.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(before => document.querySelector('canvas[aria-label=區域地圖]').toDataURL() !== before, beforePan);
  await eastButton.press('Enter');
  await page.waitForFunction(before => document.querySelector('canvas[aria-label=區域地圖]').toDataURL() === before, beforePan);
  await openLedger(page);
  assert.equal(await ledger.textContent(), rows);
  assert.deepEqual(await csv(), initialCsv);

  await openDisclosure(page, '圖層與圖例');
  await page.getByRole('button', { name: '查看學區地圖範圍', exact: true }).click();
  await summary.filter({ hasText: '本校' }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('campus'), false);
  await page.goBack();
  await summary.filter({ hasText: '東分校' }).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await summary.filter({ hasText: '東分校' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const box = await canvas.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 844, JSON.stringify(box));
  await summary.click();
  await card.getByRole('button', { name: '定位本校', exact: true }).click();
  await summary.filter({ hasText: '本校' }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('campus'), 'main');

  await page.goto(origin + '/#/search?q=分校');
  const branchResults = page.getByRole('region', { name: '搜尋結果' });
  const branches = [[east, '東分校'], [west, '西分校']];
  for (const [campus, name] of branches) {
    await branchResults.getByRole('button', { name: '開啟' + name + ' · 合成國小', exact: true }).press('Enter');
    await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('campus') === campus.id);
    await summary.filter({ hasText: name }).waitFor();
    await page.goBack();
  }

  await page.goto(origin + '/#/search?q=合成國小（西分校）');
  const result = page.getByRole('region', { name: '搜尋結果' });
  const openWest = result.getByRole('button', { name: '開啟西分校 · 合成國小', exact: true });
  await openWest.waitFor();
  assert.match(await result.innerText(), /分校.*西分校.*位置待確認.*公告範圍完整/s);
  await openWest.press('Enter');
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('campus') === west.id);
  await summary.filter({ hasText: '西分校' }).waitFor();
  await openDisclosure(page, '圖層與圖例');
  await legend.waitFor();
  assert.equal(await legend.locator('.selected-school-pin').count(), 0);
  await page.getByText('圖層與圖例', { exact: true }).click();
  await openLedger(page);
  assert.equal(await ledger.textContent(), rows);
  assert.deepEqual(await csv(), initialCsv);
});

test('regional school search narrows choices and removable shared filters recover the full scope', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.getByLabel('篩選學校').fill('石榴');
  const list = page.getByRole('region', { name: '區域學校' });
  assert.equal(await list.getByRole('button').count(), 2);
  await page.getByLabel('篩選學校').fill('石榴國小');
  await list.getByRole('button', { name: '石榴國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption({ label: '文化里' });
  await page.getByRole('button', { name: '移除條件：石榴國小學區', exact: true }).click();
  await page.getByText(/1,269 筆門牌/).waitFor();
  await page.getByRole('button', { name: '移除條件：文化里', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
  await openDisclosure(page, '圖層與圖例');
  await page.getByLabel('著色', { exact: true }).selectOption('nei');
  await openDisclosure(page, '圖層與圖例');
  await page.getByText('鄰別著色：同鄰同色', { exact: true }).waitFor();
});

test('ledger reveals school notes and all source branches; school map action clears narrower filters', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&v=10009010039');
  const ledger = await openLedger(page);
  const sources = ledger.locator('details').first();
  await sources.locator('summary').click();
  await sources.locator(':scope > :not(summary)').first().waitFor();
  assert.match(await sources.innerText(), /來源|公告原文/);
  await openDisclosure(page, '圖層與圖例');
  await page.getByRole('button', { name: '查看學區地圖範圍', exact: true }).click();
  await page.getByText('7,088 筆門牌 · 5,246 個位置', { exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('v'), false);
});

test('optional choices deduplicate school levels without losing announcement text or repeating primary schools', async t => {
  const intercept = await syntheticAssets(t, f => {
    for (const [i, entry] of f.rules.entries.slice(0, 2).entries()) for (let j = 0; j < 2; j++) entry.statements.push({ id: `optional-${i}-${j}`, scope: { kind: 'county', countyCode: '99000' }, role: 'optional', schools: [entry.schoolCode], sourceText: `自由轉入原文${i}-${j}`, page: 1, label: `合成${i ? '乙' : '甲'}國小` });
  });
  const { page } = await open(t, '#/r/99000010?site=300100_2700100~99000010001~1&addr=太平路1號', intercept);
  const choices = page.getByRole('region', { name: '門牌答案' }).locator('details').filter({ has: page.locator('summary', { hasText: '另有' }) });
  await choices.locator('summary').click();
  assert.equal(await choices.locator('summary').innerText(), '另有 1 所學校可自由轉入');
  assert.match(await choices.innerText(), /自由轉入原文1-0/);
  assert.match(await choices.innerText(), /自由轉入原文1-1/);
  assert.doesNotMatch(await choices.innerText(), /自由轉入原文0/);
});

test('announcement gaps show unmentioned results in address and estimated-neighborhood cards without inventing a school', async t => {
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/regions/99000010.json') payload.districts['99000010001/1'].primary = { kind: 'pending', label: '公告未載明', schools: [], sources: [], announcementGap: { id: 'gap-a', pages: [1], reason: '公告國小表未列', expectedRecords: 1 } };
    return payload;
  });
  const { page } = await open(t, '#/r/99000010?site=300100_2700100~99000010001~1&addr=太平路1號', intercept);
  const card = page.getByRole('region', { name: '門牌答案' });
  await card.waitFor();
  assert.match(await card.innerText(), /公告未載明/);
  assert.equal(await card.getByRole('button', { name: '查看合成甲國小學區', exact: true }).count(), 0);
  await page.goto(origin + '/#/r/99000010?focus=99000010001:1');
  const selection = page.getByRole('region', { name: '選取資訊' });
  await selection.waitFor();
  assert.match(await selection.innerText(), /公告未載明/);
  await openLedger(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載全部里鄰 CSV', exact: true }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv.split('\r\n').find(line => line.includes('村里A,1,')), /公告未載明,公告未載明/);
});

test('same-position map selection asks for a candidate instead of presenting one registration as the answer', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  const map = page.getByLabel('區域地圖', { exact: true });
  await map.waitFor();
  const box = await map.boundingBox();
  await map.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const card = page.getByRole('region', { name: '門牌答案' });
  await card.getByText('請選擇同點門牌', { exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { pressed: false }).count(), 2);
  assert.doesNotMatch(await card.innerText(), /門牌登記：/);
});

test('address answers use stored same-level and larger-scope fallbacks rather than the neighborhood school union', async t => {
  for (const largerScope of [false, true]) {
    const intercept = await syntheticAssets(t, f => {
      conditionalRegion(f);
      const aFallback = { id: 'a-fallback', scope: { kind: 'region', regionCode: '99000010' }, schools: ['990001'], role: 'primary', sourceText: largerScope ? '較大範圍回退公告' : '同層無條件公告', label: '合成甲國小', page: 1 };
      if (largerScope) for (const entry of f.rules.entries.slice(0, 2)) for (const statement of entry.statements.filter(s => s.scope.regionCode === '99000010')) {
        statement.scope = { kind: 'neighborhoods', regionCode: '99000010', villageCode: '99000010001', sourceName: '村里A', neighborhoods: [1] };
        if (statement.schools.includes('990002')) statement.overrides = [{ statementId: 'a-fallback', reason: '明確門牌條件優先' }];
      }
      f.rules.entries[0].statements.push(aFallback);
    });
    const { page } = await open(t, '#/r/99000010?site=300300_2700100~99000010001~1&addr=太平路4號', intercept);
    const card = page.getByRole('region', { name: '門牌答案' });
    await card.waitFor();
    await card.getByText('國小公告原文', { exact: true }).click();
    assert.match(await card.innerText(), largerScope ? /較大範圍回退公告/ : /同層無條件公告/);
    assert.doesNotMatch(await card.innerText(), /來源 b-two|來源 b-three/);
  }
});

test('unmapped locality originals and all same-position school registrations stay visible', async t => {
  const intercept = await syntheticAssets(t, f => {
    f.a.addresses.push({ ...f.a.addresses[0], sourceRow: 20, village: '村里A', neighborhood: '2' });
    f.rules.entries[0].statements.push({ id: 'unmapped-a', scope: { kind: 'unmapped', regionCode: '99000010', locality: '石仔坑' }, schools: ['990001'], role: 'primary', sourceText: '石仔坑公告原文', label: '合成甲國小', page: 1 });
  });
  const { page } = await open(t, '#/r/99000010?school=990001', intercept);
  const card = page.getByRole('region', { name: '學校卡' });
  await card.waitFor();
  await card.locator('.school-campus-details > summary').press('Enter');
  assert.equal(await card.getByText('門牌登記 · 村里A第 1 鄰', { exact: true }).isVisible(), true);
  assert.equal(await card.getByText('門牌登記 · 村里A第 2 鄰', { exact: true }).isVisible(), true);
  assert.match(await card.innerText(), /不完整.*有對不到村里的範圍/s);
  await card.getByText('公告說明', { exact: true }).click();
  assert.match(await card.innerText(), /對不到村里的範圍：石仔坑公告原文/);
  await page.getByRole('tab', { name: '核對', exact: true }).click();
  await openDisclosure(page, '對不到村里的公告範圍');
  assert.match(await page.getByRole('region', { name: '核對清單' }).innerText(), /石仔坑公告原文/);
});

test('all nineteen Douliu school filters in Douliu scope retain the frozen legacy page source-record and position totals', async t => {
  const { page: legacy } = await open(t);
  await legacy.goto(origin + '/Douliu-TGOS-Map.html');
  await legacy.locator('#schoolList button').first().waitFor();
  const { page } = await open(t);
  const districts = JSON.parse(fs.readFileSync('dist/school-districts/10009.json')).schools;
  for (const school of require('../data/schools.json').schools) {
    const cancel = legacy.getByRole('button', { name: '取消選擇', exact: true });
    if (await cancel.count()) await cancel.click();
    await legacy.locator('#schoolList').getByRole('button', { name: new RegExp(school.name) }).click();
    const expected = await legacy.locator('#total').innerText();
    const rows = districts.find(item => item.code === school.code)?.rows || [];
    const crossRegion = new Set(rows.map(row => row.regionCode)).size > 1;
    await page.goto(origin + '/#/r/10009010?school=' + school.code + (crossRegion ? '&scope=10009010' : ''));
    await page.getByText(expected, { exact: true }).waitFor();
  }
});

test('all twenty collected Yunlin regions render their source counts and map without runtime errors', async t => {
  const { page } = await open(t);
  const regions = JSON.parse(fs.readFileSync('dist/coverage.json')).regions.filter(r => r.package && r.countyCode === '10009');
  assert.equal(regions.length, 20);
  for (const region of regions) {
    const data = JSON.parse(fs.readFileSync('dist/' + region.package.path));
    await page.goto(origin + '/#/r/' + region.code);
    await page.getByRole('heading', { name: region.name, exact: true }).waitFor();
    await page.getByLabel('區域地圖', { exact: true }).waitFor();
    await page.getByText(new RegExp(`^${data.stats.records.toLocaleString('zh-TW')} 筆門牌 ·`)).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
  }
});

test('CSV condition text preserves parity constrained number ranges', async t => {
  const intercept = await syntheticAssets(t, f => {
    conditionalRegion(f);
    for (const entry of f.rules.entries) for (const statement of entry.statements) if (statement.condition?.kind === 'range' && statement.condition.from === 1) statement.condition.parity = 'odd';
  });
  const { page } = await open(t, '#/r/99000010', intercept);
  await openLedger(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載全部里鄰 CSV', exact: true }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /1 至 1 號（單號）/);
});

test('school CSV filenames retain region, academic year, school and village scope', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&v=10009010039');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('region', { name: '學校卡', exact: true }).getByRole('button', { name: '下載 CSV', exact: true }).click()]);
  assert.equal(download.suggestedFilename(), '斗六市115學年度學區里鄰_鎮東國小_文化里.csv');
});

test('school cards retain village and neighborhood totals and can focus a whole covered village', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602');
  const card = page.getByRole('region', { name: '學校卡' });
  await card.waitFor();
  assert.match(await card.innerText(), /學區涵蓋 7 村里 · 100 鄰/);
  await chooseLens(page, '查門牌');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  await chooseLens(page, '找學校');
  await openDisclosure(page, '學區涵蓋 7 村里 · 100 鄰');
  await card.getByRole('button', { name: '文化里 · 1–20 鄰', exact: true }).click();
  const selectionParams = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(selectionParams.has('site'), false);
  assert.equal(selectionParams.has('addr'), false);
  const focus = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('focus');
  assert.equal(focus, '10009010039:1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20');
  await page.getByRole('region', { name: '選取資訊' }).waitFor();
});

test('address school actions open the full district and Back restores the address query', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=文化路205號&v=10009010032');
  const first = page.getByLabel('門牌清單', { exact: true }).getByRole('button').first();
  await first.click();
  const answer = page.getByRole('region', { name: '門牌答案' });
  const addressURL = page.url();
  await answer.getByRole('button', { name: '查看鎮東國小學區', exact: true }).click();
  await page.getByText('7,088 筆門牌 · 5,246 個位置', { exact: true }).waitFor();
  const scope = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  for (const key of ['q', 'v', 'n', 'audit', 'site', 'addr', 'focus']) assert.equal(scope.has(key), false);
  await page.goBack();
  await answer.waitFor();
  assert.equal(page.url(), addressURL);
  assert.match(await answer.innerText(), /文化路205號/);

  await page.goto(origin + '/#/r/10009010?school=094602&q=文化路205號&v=10009010032');
  const card = page.getByRole('region', { name: '學校卡' });
  await card.getByRole('button', { name: /^信義里 ·/ }).click();
  await page.getByRole('region', { name: '選取資訊' }).getByText(/^推估鄰別：信義里/).waitFor();
  const village = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(village.has('q'), false);
  assert.equal(village.has('v'), false);
  assert.ok(village.has('focus'));
});

test('reset region query clears combined conditions and restores default layers and coloring', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號&color=nei&layers=area&ledger=junior');
  await openDisclosure(page, '圖層與圖例');
  await page.getByRole('button', { name: '重設區域查詢', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  assert.equal(await page.getByRole('tab', { name: '找學校', exact: true }).getAttribute('aria-selected'), 'true');
  await openDisclosure(page, '圖層與圖例');
  assert.equal(await page.getByLabel('門牌點', { exact: true }).isChecked(), true);
  assert.equal(await page.getByLabel('著色', { exact: true }).inputValue(), 'primary');
});

test('doorplate blue roles and selected tabs meet AA with a non-color selection cue', async t => {
  const { page } = await open(t, '#/r/10009010?layers=area');
  const tab = page.getByRole('tab', { name: '找學校', exact: true });
  await tab.waitFor();
  const styles = await page.evaluate(() => {
    const header = getComputedStyle(document.querySelector('header'));
    const tab = document.querySelector('[role=tab][aria-selected=true]');
    const selected = getComputedStyle(tab);
    const body = getComputedStyle(document.body);
    return { header: header.backgroundColor, foreground: selected.color, background: selected.backgroundColor,
      cue: getComputedStyle(tab, '::before').content, font: body.fontFamily, numeric: body.fontVariantNumeric, text: body.color };
  });
  assert.equal(styles.header, 'rgb(28, 78, 143)');
  assert.equal(styles.text, 'rgb(15, 35, 64)');
  assert.equal(await page.getByRole('search', { name: '全國搜尋' }).getByRole('searchbox').evaluate(el => getComputedStyle(el).color), 'rgb(15, 35, 64)');
  assert.equal(styles.background, 'rgb(240, 179, 35)');
  assert.match(styles.font, /Noto Sans TC/);
  assert.equal(styles.numeric, 'tabular-nums');
  assert.match(styles.cue, /✓/);
  assert.ok(contrast(styles.foreground, styles.background) >= 4.5);
});
function contrast(a, b) {
  function luminance(rgb) {
    const values = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
  }
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}

test('address doorplate separates registered neighborhood and street with four screws and AA text', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?lens=address&layers=area', intercept);
  await openDisclosure(page, '瀏覽本區門牌');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const plate = page.getByRole('group', { name: '門牌登記' });
  await plate.waitFor();
  assert.match(await plate.innerText(), /村里A第 1 鄰\s+太平路2號/);
  const style = await plate.evaluate(el => {
    const s = getComputedStyle(el);
    return { color: s.color, background: s.backgroundColor, screws: s.backgroundImage, radius: s.borderRadius };
  });
  assert.equal(style.background, 'rgb(28, 78, 143)');
  assert.equal((style.screws.match(/radial-gradient/g) || []).length, 4);
  assert.ok(contrast(style.color, style.background) >= 4.5);
  await (await openLedger(page)).getByRole('button', { name: '村里A第 1 鄰', exact: true }).click();
  const selection = page.getByRole('region', { name: '選取資訊' });
  assert.match(await selection.innerText(), /推估鄰界，非官方界線/);
  assert.equal(await selection.getByRole('group', { name: '推估鄰別' }).count(), 1);
});

test('keyboard tabs, layers, filter removal and candidates retain visible focus after navigation', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?layers=area', intercept);
  const school = page.getByRole('tab', { name: '找學校', exact: true });
  await school.focus();
  await page.keyboard.press('ArrowRight');
  const address = page.getByRole('tab', { name: '查門牌', exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute('id') === 'region-lens-address');
  assert.equal(await address.getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('tabpanel', { name: '查門牌', exact: true }).count(), 1);
  assert.equal(await address.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  await openDisclosure(page, '圖層與圖例');
  const dots = page.getByRole('checkbox', { name: '門牌點', exact: true });
  await dots.focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.activeElement?.closest('label')?.textContent === '門牌點');
  assert.equal(await dots.isChecked(), true);
  await openDisclosure(page, '瀏覽本區門牌');
  const candidate = page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true });
  await candidate.focus();
  await page.keyboard.press('Enter');
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  const doorplate = answer.getByRole('group', { name: '門牌登記', exact: true });
  await doorplate.getByText('太平路2號', { exact: true }).waitFor();
  assert.match(await answer.innerText(), /門牌登記：村里A第 1 鄰/);
  assert.equal(await doorplate.evaluate(el => el === document.activeElement), true);
  await openDisclosure(page, '進階條件');
  await page.getByRole('combobox', { name: '村里', exact: true }).selectOption('99000010001');
  const remove = page.getByRole('button', { name: '移除條件：村里A', exact: true });
  await remove.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !location.hash.includes('v='));
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab');
  assert.equal(await page.getByRole('tab', { selected: true }).evaluate(el => el.matches(':focus-visible')), true);
});

test('district legend separates five statuses from estimated boundaries and conditional labels pass AA', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?layers=area&color=junior', intercept);
  await openDisclosure(page, '圖層與圖例');
  const legend = page.getByRole('group', { name: '學區狀態圖例', exact: true });
  await legend.waitFor();
  for (const label of ['一般', '自由學區', '依門牌判定', '依學生條件分校', '待核對']) assert.match(await legend.innerText(), new RegExp(label));
  const patterns = await legend.locator('.district-swatch').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundImage));
  assert.equal(patterns[0], 'none');
  assert.match(patterns[1], /135deg/);
  assert.ok((patterns[1].match(/rgb\(/g) || []).length >= 3);
  assert.notEqual(patterns[2], patterns[1], 'address decisions have their own point symbol');
  assert.match(patterns[3], /rgb\(/);
  assert.notEqual(patterns[1], patterns[3]);
  assert.match(patterns[4], /128, 137, 150/);
  await chooseLens(page, '查門牌');
  await openDisclosure(page, '瀏覽本區門牌');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路3號', exact: true }).click();
  const badges = await page.getByRole('region', { name: '門牌答案' }).locator('.district-badge').evaluateAll(nodes => nodes.map(el => ({ text: el.textContent, color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor })));
  assert.ok(badges.some(b => /待核對/.test(b.text)));
  assert.ok(badges.some(b => /依學生條件/.test(b.text)));
  for (const badge of badges) {
    assert.notEqual(badge.background, 'rgb(240, 179, 35)');
    assert.ok(contrast(badge.color, badge.background) >= 4.5, badge.text);
  }
  const map = page.locator('.map-section');
  await openDisclosure(page, '圖層與圖例');
  assert.match(await map.innerText(), /男生.*女生/s);
  assert.match(await map.innerText(), /推估鄰界，非官方界線/);
});

test('map renders student conditions as horizontal bands and reserves amber for selected school', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?color=junior&layers=area', intercept);
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  const band = await canvas.evaluate(el => {
    const { data } = el.getContext('2d').getImageData(310, 230, 30, 20);
    return Array.from({ length: 20 }, (_, y) => Array.from({ length: 30 }, (_, x) => [...data.slice((y * 30 + x) * 4, (y * 30 + x) * 4 + 4)].join(',')));
  });
  assert.ok(band.every(row => new Set(row).size === 1), 'each horizontal stripe is constant across its width');
  assert.equal(new Set(band.map(row => row[0])).size, 2, 'both student-condition schools are painted');
  assert.ok(band.every(row => +row[0].split(',')[3] > 0 && +row[0].split(',')[3] < 255), 'estimated fill is translucent');
  await page.goto(origin + '/#/r/99000010?school=990003&color=junior&layers=area');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  const selectedPixels = await canvas.evaluate(el => {
    const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height);
    let amber = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 240) < 2 && Math.abs(data[i + 1] - 179) < 2 && Math.abs(data[i + 2] - 35) < 2 && data[i + 3]) amber++;
    return amber;
  });
  assert.ok(selectedPixels > 100, 'selected school is highlighted within its condition bands');
});

test('selected school, ledger row and address candidate expose selection without color alone', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?school=990001&layers=area', intercept);
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  await openSchoolChooser(page);
  const school = page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '合成甲國小', exact: true });
  await school.waitFor();
  assert.equal(await school.getAttribute('aria-pressed'), 'true');
  assert.equal(await school.locator('svg[aria-hidden=true]').count(), 1);
  await (await openLedger(page)).getByRole('button', { name: '村里A第 1 鄰', exact: true }).click();
  const selectedRow = page.getByRole('table', { name: '學區里鄰一覽表' }).getByRole('row', { selected: true });
  assert.match(await selectedRow.innerText(), /村里A/);
  await page.goto(origin + '/#/r/99000010?layers=area');
  await chooseLens(page, '查門牌');
  await openDisclosure(page, '瀏覽本區門牌');
  const candidate = page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true });
  await candidate.click();
  assert.equal(await candidate.getAttribute('aria-pressed'), 'true');
  assert.match(await candidate.evaluate(el => getComputedStyle(el, '::before').content), /✓/);
  assert.match(await page.getByRole('region', { name: '門牌答案' }).innerText(), /依門牌判定/);
});

test('a mixed registration paints every candidate school plus gray pending stripes', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion);
  const { page } = await open(t, '#/r/99000010?color=primary&layers=area', intercept);
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  const colors = await canvas.evaluate(el => {
    const { data } = el.getContext('2d').getImageData(310, 230, 30, 20);
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = [...data.slice(i, i + 4)].join(',');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts].filter(([, count]) => count >= 70).map(([color]) => color);
  });
  assert.equal(colors.length, 3, 'two different address decisions plus the gray pending band');
  assert.ok(colors.some(color => color.split(',').slice(0, 3).every((value, i) => Math.abs(+value - [128, 137, 150][i]) <= 1)), 'gray warning band remains visible on the estimated fill');
});

test('three-school free stripes and dashed estimated boundaries survive both school coloring modes', async t => {
  const intercept = await syntheticAssets(t, f => {
    f.a.addresses = f.a.addresses.slice(0, 2);
    f.a.addresses[1].x = '300160'; f.a.addresses[1].y = '2700100';
    const free = { ...f.rules.entries[0].statements[0], schools: ['990001', '990002', '990004'], label: '三校自由學區' };
    f.rules.entries[0].statements[0] = free;
    f.rules.entries[1].statements.push({ ...free, id: 'free-two' });
    f.schools.push({ ...f.schools[0], code: '990004', name: '合成丙國小' });
    f.rules.entries.push({ rowId: 'P3', schoolCode: '990004', level: 'primary', regionCode: '99000010', notes: [], omitted: [], statements: [{ ...free, id: 'free-three' }] });
  });
  const { page } = await open(t, '#/r/99000010?v=99000010001&color=primary&layers=area', intercept);
  const legend = page.getByRole('group', { name: '資料等級圖例', exact: true });
  await legend.waitFor();
  assert.match(await legend.innerText(), /官方里界.*門牌登記.*推估鄰界，非官方界線/s);
  assert.equal(await legend.getByText('官方里界', { exact: true }).evaluate(el => getComputedStyle(el, '::before').borderTopStyle), 'solid');
  assert.equal(await legend.getByText('推估鄰界，非官方界線', { exact: true }).evaluate(el => getComputedStyle(el, '::before').borderTopStyle), 'dashed');
  const canvas = page.getByLabel('區域地圖', { exact: true });
  const colors = await canvas.evaluate(el => {
    const { data } = el.getContext('2d').getImageData(390, 230, 30, 20), counts = new Map();
    for (let i = 0; i < data.length; i += 4) { const key = [...data.slice(i, i + 4)].join(','); counts.set(key, (counts.get(key) || 0) + 1); }
    return [...counts].filter(([, count]) => count >= 70).length;
  });
  assert.equal(colors, 3, 'all three schools have visible stripe area');
  for (const mode of ['primary', 'junior']) {
    await openDisclosure(page, '圖層與圖例');
  await page.getByLabel('著色', { exact: true }).selectOption(mode);
    const alpha = await canvas.evaluate(el => {
      const { data } = el.getContext('2d').getImageData(449, 220, 2, 30);
      return Array.from({ length: 30 }, (_, y) => Math.max(data[y * 8 + 3], data[y * 8 + 7]));
    });
    assert.ok(alpha.some(value => value > 180), mode + ' has boundary strokes');
    assert.ok(alpha.some(value => value < 160), mode + ' has gaps between boundary dashes');
    assert.match(await legend.innerText(), /推估鄰界，非官方界線/);
  }
});

test('desktop school-first view keeps its controls and school doorplate beside the map', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&layers=area,pins');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const card = page.getByRole('region', { name: '學校卡' });
  await card.waitFor();
  const tabs = await page.getByRole('tablist', { name: '查詢角度' }).boundingBox();
  const map = await page.getByLabel('區域地圖', { exact: true }).boundingBox();
  const box = await card.boundingBox();
  assert.ok(tabs.x < map.x && tabs.x + tabs.width <= map.x, 'query angles sit above the school sidebar');
  assert.ok(map.y < 350, 'map is visible near the top of the desktop workspace');
  const zoom = await page.getByRole('group', { name: '地圖縮放' }).boundingBox();
  assert.ok(zoom.y + zoom.height <= map.y);
  assert.ok(box.x < map.x);
  assert.match(await card.getByRole('group', { name: '門牌登記' }).innerText(), /鎮東里第 7 鄰\s+文化路205號/);
});

test('mobile selected school keeps its address, map and change-school controls in the first screen', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.setViewportSize({ width: 390, height: 844 });
  const list = page.getByRole('region', { name: '區域學校' });
  const filter = list.getByRole('searchbox', { name: '篩選學校' });
  await filter.fill('鎮東');
  await list.getByRole('button', { name: '鎮東國小', exact: true }).press('Enter');

  const card = page.getByRole('region', { name: '學校卡' });
  const heading = card.getByRole('heading', { name: '鎮東國小', exact: true });
  await heading.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const address = card.getByText(/文化路205號/).filter({ visible: true });
  const map = page.getByLabel('區域地圖', { exact: true });
  const canvas = await map.boundingBox();
  const addressBox = await address.boundingBox();
  assert.ok(addressBox.y >= 0 && addressBox.y + addressBox.height <= canvas.y, JSON.stringify(addressBox));
  assert.ok(canvas.y >= 0 && canvas.y + canvas.height <= 844, JSON.stringify(canvas));
  const zoom = await page.getByRole('group', { name: '地圖縮放' }).boundingBox();
  const boundaryLegend = await page.getByRole('group', { name: '資料等級圖例' }).boundingBox();
  const districtLegend = page.getByRole('group', { name: '學區狀態圖例' });
  assert.ok(zoom.y + zoom.height <= canvas.y && canvas.y - (zoom.y + zoom.height) < 20, JSON.stringify({ zoom, canvas }));
  assert.ok(boundaryLegend.y >= canvas.y + canvas.height);
  const change = card.getByRole('button', { name: '更換學校', exact: true });
  assert.equal(await change.getAttribute('aria-expanded'), 'false');
  assert.equal(await change.evaluate(el => el === document.activeElement), true);
  assert.equal(await filter.isVisible(), false);
  const changeBox = await change.boundingBox();
  assert.ok(changeBox.y >= 0 && changeBox.y + changeBox.height < canvas.y, JSON.stringify(changeBox));
  assert.equal(await districtLegend.isVisible(), false);
  await openDisclosure(page, '圖層與圖例');
  await districtLegend.waitFor();
  assert.match(await districtLegend.innerText(), /一般.*自由學區.*待核對/s);

  await page.keyboard.press('Escape');
  const before = page.url();
  await change.press('Enter');
  assert.equal(await change.getAttribute('aria-expanded'), 'true');
  await filter.fill('石榴');
  assert.equal(page.url(), before);
  await list.getByRole('button', { name: '石榴國小', exact: true }).press('Enter');
  await card.getByRole('heading', { name: '石榴國小', exact: true }).waitFor();
  assert.equal(await filter.isVisible(), false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await change.waitFor();
  assert.equal(await change.getAttribute('aria-expanded'), 'false');
  assert.equal(await filter.isVisible(), false);
  await change.press('Enter');
  await filter.waitFor();
});

test('selected-school summary links directly to the ledger and downloads CSV while details stay closed', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602');
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.getByRole('region', { name: '學校卡' });
  const details = card.locator('details').filter({ hasText: '公告說明' });
  await details.waitFor();
  assert.equal(await details.evaluate(node => node.open), false);
  assert.match(await card.innerText(), /學區涵蓋 7 村里 · 100 鄰/);
  const [download] = await Promise.all([
    page.waitForEvent('download'), card.getByRole('button', { name: '下載 CSV' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), '斗六市115學年度學區里鄰_鎮東國小.csv');
  const url = page.url();
  await card.getByRole('button', { name: '學區里鄰一覽表' }).press('Enter');
  const ledger = page.getByRole('table', { name: '學區里鄰一覽表' });
  assert.equal(await ledger.evaluate(node => node === document.activeElement), true);
  assert.ok((await ledger.boundingBox()).y < 844);
  assert.equal(await ledger.getByRole('row').count(), 101);
  assert.equal(await page.getByRole('button', { name: '下載全部里鄰 CSV', exact: true }).count(), 1);
  assert.equal(await details.evaluate(node => node.open), false);
  assert.equal(page.url(), url);
});

test('mobile address answer leaves the map visible when a school also remains selected', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&lens=address&q=文化路205號');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('門牌清單', { exact: true })
    .getByRole('button', { name: '鎮東里 文化路205號', exact: true }).click();
  const answer = page.getByRole('region', { name: '門牌答案' });
  await answer.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const canvas = await page.getByLabel('區域地圖', { exact: true }).boundingBox();
  const answerBox = await answer.boundingBox();
  assert.ok(canvas.y >= 0 && canvas.y + 80 < answerBox.y, JSON.stringify({ canvas, answerBox }));
  assert.ok(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('school'));
});

test('homepage self-hosts only the font slices needed by its visible text', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const fonts = [...new Set(requests.filter(url => /\.woff2$/.test(url)))];
  assert.ok(fonts.length > 0, 'Noto Sans TC loads from the published site even when a system copy exists');
  assert.ok((await renderedHeadingFonts(page)).some(font => font.isCustomFont && font.glyphCount > 0), 'the downloaded font actually renders the heading');
  assert.ok(fonts.every(url => new URL(url).origin === origin));
  const rules = await page.evaluate(() => {
    const faces = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(rule => rule.type === CSSRule.FONT_FACE_RULE);
    return faces.map(rule => ({ source: rule.style.getPropertyValue('src'), ranges: rule.style.getPropertyValue('unicode-range'), weight: rule.style.getPropertyValue('font-weight') }));
  });
  assert.deepEqual([...new Set(rules.map(rule => rule.weight))].sort(), ['400', '700']);
  assert.ok(fonts.length < rules.length, 'unneeded Unicode slices are not eagerly downloaded');
  const visibleText = await page.locator('body').innerText();
  for (const url of fonts) {
    const face = rules.find(rule => rule.source.includes(new URL(url).pathname.split('/').pop()));
    assert.ok(face?.ranges, url);
    const intervals = face.ranges.split(',').map(range => range.trim().replace(/^U\+/i, '').split('-').map(value => parseInt(value, 16)));
    assert.ok([...visibleText].some(char => intervals.some(([lo, hi = lo]) => char.codePointAt(0) >= lo && char.codePointAt(0) <= hi)), 'downloaded slice covers text on the homepage: ' + url);
  }
  const bytes = fonts.reduce((sum, url) => sum + fs.statSync('dist' + new URL(url).pathname).size, 0);
  t.diagnostic(`Homepage fonts: ${fonts.length} slices, ${bytes} bytes; available faces: ${rules.length}`);
});

async function renderedHeadingFonts(page) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'header h1' });
    return (await session.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
  } finally { await session.detach(); }
}

test('failed hosted font requests fall back to system glyphs and leave navigation usable', async t => {
  let failedFonts = 0;
  const { page } = await open(t, '#/', async (route, url) => {
    if (url.pathname.endsWith('.woff2')) { failedFonts++; await route.abort(); return true; }
  });
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.ok(failedFonts > 0);
  const fonts = await renderedHeadingFonts(page);
  assert.ok(fonts.length && fonts.every(font => !font.isCustomFont && font.glyphCount > 0), 'the actual rendered glyphs come from system fonts');
  const title = page.getByRole('heading', { name: '學區里', exact: true });
  assert.equal(await title.isVisible(), true);
  assert.equal(await page.title(), '學區里 SchoolLi｜臺灣國中小學區查詢');
  await enterOverviewRegion(page, true);
  await page.getByRole('tab', { name: '查門牌', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('tabpanel', { name: '查門牌', exact: true }).waitFor();
  assert.match(await page.locator('body').innerText(), /56,579 筆門牌/);
});

test('national search matches school names and villages with status and no district or region downloads', async t => {
  const { page, requests } = await open(t, '#/search?q=雲林縣斗六市鎮東國小');
  await page.getByRole('button', { name: '開啟鎮東國小', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /門牌定位/);
  assert.match(await page.locator('main').innerText(), /完整/);
  assert.equal(requests.filter(url => /\/school-districts\/|\/regions\//.test(url)).length, 0);
  await page.goto(origin + '/#/search?q=斗六市文化里');
  await page.getByRole('link', { name: '雲林縣斗六市文化里', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
});

test('national search explains uncollected regions and villages, and school cards stay searchable', async t => {
  const { page, requests } = await open(t, '#/search?q=宜蘭縣宜蘭市中山路1號');
  await page.getByText('尚未收錄', { exact: true }).first().waitFor();
  assert.match(await page.locator('main').innerText(), /付費申請/);
  assert.equal(await page.getByRole('link', { name: '宜蘭縣總覽', exact: true }).first().getAttribute('href'), '#/?county=10002');
  await page.goto(origin + '/#/search?q=介壽村');
  await page.getByText('尚未收錄', { exact: true }).first().waitFor();
  assert.match(await page.locator('main').innerText(), /連江縣南竿鄉介壽村/);
  assert.match(await page.locator('main').innerText(), /門牌資料未公開/);
  await page.goto(origin + '/#/search?q=宜蘭縣宜蘭市光復國小');
  await page.getByRole('button', { name: '開啟光復國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /校址位於宜蘭市（尚未收錄）/);
  assert.match(await page.locator('main').innerText(), /學區尚未收錄/);
  assert.equal(new URL(page.url()).hash, '#/search?q=' + encodeURIComponent('宜蘭縣宜蘭市光復國小'));
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
});

test('national address search resolves one region, locality and excluded source addresses without guessing', async t => {
  const { page, requests } = await open(t, '#/search?q=斗六市保竹７０號');
  await page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ }).waitFor();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
  assert.ok(requests.some(url => url.endsWith('/regions/10009010.json')));
  const link = page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ });
  const target = await link.getAttribute('href');
  assert.match(target, /^#\/r\/10009010\?/);
  const params = new URLSearchParams(target.split('?')[1]);
  assert.equal(params.get('addr'), '保竹70號');
  assert.ok(params.get('site'));
  await link.click();
  await page.getByRole('region', { name: '門牌答案', exact: true }).waitFor();
  await page.goto(origin + '/#/search?q=雲林縣古坑鄉荷苞村荷苞厝５８-３號');
  await page.getByText('來源鄰別為 0，未收錄', { exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /荷苞厝58之3號/);
  assert.doesNotMatch(await page.locator('main').innerText(), /查無已收錄的門牌/);
  assert.equal(await page.locator('.national-results a[href*="addr="]').count(), 0);
});

test('national same-road candidates wait for keyboard choice, preserve counts and reload identically', async t => {
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/coverage.json') {
      const real = JSON.parse(fs.readFileSync('dist/coverage.json'));
      payload.regions = payload.regions.filter(r => r.code !== '10009010');
      payload.regions.push(real.regions.find(r => r.code === '10009010'));
    }
    if (path === '/addresses.json') {
      payload.entries = payload.entries.filter(e => e.regionCode !== '99000020');
      payload.entries.push(...JSON.parse(fs.readFileSync('dist/addresses.json')).entries.filter(e => e.regionCode === '10009010'));
    }
    return payload;
  });
  const { page, requests } = await open(t, '#/search?q=太平路48號', intercept);
  await page.getByRole('link', { name: '雲林縣斗六市：太平路', exact: true }).waitFor();
  await page.getByRole('link', { name: '合成縣甲：太平路', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /該路段收錄門牌 369 筆/);
  const content = await page.locator('.national-results').innerText();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
  await page.reload();
  await page.getByRole('link', { name: '雲林縣斗六市：太平路', exact: true }).waitFor();
  assert.equal(await page.locator('.national-results').innerText(), content);
  const count = await page.evaluate(() => history.length);
  const choice = page.getByRole('link', { name: '雲林縣斗六市：太平路', exact: true });
  await choice.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => history.length), count + 1);
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '太平路48號');
  await page.goBack();
  await page.getByRole('link', { name: '雲林縣斗六市：太平路', exact: true }).waitFor();
});

test('national no-match search offers partial school and village suggestions without loading regions', async t => {
  const { page, requests } = await open(t, '#/search?q=斗六市文化里鎮東國小附近999號');
  await page.getByText('查無已收錄的門牌', { exact: true }).waitFor();
  await page.getByRole('link', { name: '建議搜尋：鎮東國小', exact: true }).waitFor();
  await page.getByRole('link', { name: '建議搜尋：文化里', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
  await page.goto(origin + '/#/search?q=斗六市保竹999999號');
  await page.getByText('查無已收錄的門牌', { exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /學校.*村里/);
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
});

test('header national search works from a region, adds history and has visible keyboard focus and AA contrast', async t => {
  const { page } = await open(t, '#/r/10009010');
  const search = page.locator('header').getByRole('searchbox', { name: '搜尋', exact: true });
  await search.waitFor();
  const before = await page.evaluate(() => history.length);
  await search.fill('鎮東國小');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '開啟鎮東國小', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => history.length), before + 1);
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '鎮東國小');
  await page.locator('header').getByRole('searchbox').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').innerText(), '搜尋');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').innerText(), '開啟鎮東國小');
  const styles = await page.locator(':focus').evaluate(node => {
    const style = getComputedStyle(node);
    return { width: style.outlineWidth, outline: style.outlineStyle, color: style.color, background: style.backgroundColor };
  });
  assert.ok(parseFloat(styles.width) >= 2 && styles.outline !== 'none');
  function luminance(color) {
    const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  }
  const values = [luminance(styles.color), luminance(styles.background)].sort((a, b) => b - a);
  assert.ok((values[0] + .05) / (values[1] + .05) >= 4.5);
  await page.keyboard.press('Enter');
  await page.getByRole('region', { name: '學校卡' }).getByRole('heading', { name: '鎮東國小', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => history.length), before + 2);
  await page.goBack();
  await page.getByRole('button', { name: '開啟鎮東國小', exact: true }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
});

test('national school navigation prefers collected campus, otherwise most district neighborhoods', async t => {
  const intercept = await syntheticAssets(t);
  const { page, requests } = await open(t, '#/search?q=合成國中', intercept);
  await page.getByRole('button', { name: '開啟合成國中', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/school-districts\/|\/regions\//.test(url)).length, 0);
  await page.getByRole('button', { name: '開啟合成國中', exact: true }).click();
  await page.getByRole('heading', { name: '乙', exact: true }).waitFor();
  assert.match(new URL(page.url()).hash, /^#\/r\/99000020\?/);
  assert.deepEqual(requests.map(url => new URL(url).pathname).filter(path => path.startsWith('/regions/')), [
    '/regions/99000020.json', '/regions/99000010.json',
  ]);
  const scope = page.getByRole('group', { name: '學區顯示範圍', exact: true });
  assert.deepEqual(await scope.getByRole('button').allTextContents(), ['全部學區', '乙（校址）', '甲']);

  const fallback = await syntheticAssets(t, () => {}, value => value, regions => regions.slice(0, 1));
  const second = await open(t, '#/search?q=合成國中', fallback);
  await second.page.getByRole('button', { name: '開啟合成國中', exact: true }).click();
  await second.page.getByRole('heading', { name: '甲', exact: true }).waitFor();
  assert.match(new URL(second.page.url()).hash, /^#\/r\/99000010\?/);
  assert.deepEqual(second.requests.map(url => new URL(url).pathname).filter(path => path.startsWith('/regions/')), [
    '/regions/99000010.json',
  ]);
  assert.equal(await second.page.getByRole('group', { name: '學區顯示範圍', exact: true }).count(), 0);
});

test('national result ordering uses exact-prefix-partial matches, address-first for house numbers and road counts', async t => {
  const intercept = await syntheticAssets(t, f => {
    f.schools[0].name = '甲太平路48號國小';
    f.schools[1].name = '太平路';
    f.schools[2].name = '太平路國中';
  }, (payload, path) => {
    if (path === '/villages.json') payload.villages.find(v => v.regionCode === '99000010').name = '太平路村';
    return payload;
  });
  const { page } = await open(t, '#/search?q=太平路', intercept);
  await page.getByRole('button', { name: '開啟太平路', exact: true }).waitFor();
  const items = await page.locator('.national-results article').allTextContents();
  assert.equal(await page.locator('.national-results article h3').first().innerText(), '太平路');
  assert.match(items[1], /^太平路國中/);
  assert.match(items[2], /^甲太平路48號國小/);
  assert.match(items[3], /太平路村/);
  assert.match(items[4], /合成縣乙：太平路/);
  assert.match(items[5], /合成縣甲：太平路/);
  await page.goto(origin + '/#/search?q=太平路48號');
  await page.getByRole('button', { name: '開啟甲太平路48號國小', exact: true }).waitFor();
  const numbered = await page.locator('.national-results article').allTextContents();
  assert.match(numbered[0], /合成縣乙：太平路/);
  assert.match(numbered[1], /合成縣甲：太平路/);
  assert.match(numbered[2], /^甲太平路48號國小/);
});

test('county overview links preserve valid county and town and clear invalid combinations', async t => {
  const { page } = await open(t, '#/?county=10009&town=10009010');
  await page.getByRole('heading', { name: '雲林縣', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/?county=10009&town=10009010');
  for (const query of ['county=99999', 'county=10002&town=10009010', 'town=10009010']) {
    await page.goto(origin + '/#/?' + query);
    await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, '#/');
  }
});

test('national search accepts full school names and normalized address input without a county prefix', async t => {
  const { page, requests } = await open(t, '#/search?q=雲林縣立鎮東國民小學');
  await page.getByRole('button', { name: '開啟鎮東國小', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
  await page.goto(origin + '/#/search?q=保竹%2070號');
  await page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ }).waitFor();
  assert.match(await page.locator('.national-results').innerText(), /第 \d+ 鄰/);
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
  await page.goto(origin + '/#/search?q=宜蘭縣');
  await page.getByText('尚未收錄', { exact: true }).first().waitFor();
  assert.equal(await page.getByRole('link', { name: '宜蘭縣總覽', exact: true }).getAttribute('href'), '#/?county=10002');
  await page.goto(origin + '/#/search?q=台南市');
  await page.getByText('已收錄 37 / 37 個行政區', { exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: '臺南市總覽', exact: true }).getAttribute('href'), '#/?county=67000');
  await page.goto(origin + '/#/search?q=台南市新營區');
  assert.equal(await page.getByRole('link', { name: '進入新營區', exact: true }).getAttribute('href'), '#/r/67000010');
});

test('national search rejects malformed address indexes and retries a corrected response', async t => {
  let bad = true;
  const { page, requests } = await open(t, '#/search?q=保竹70號', async (route, url) => {
    if (url.pathname === '/addresses.json' && bad) {
      await route.fulfill({ json: { formatVersion: 1, entries: [{ regionCode: '10009010', countyCode: '10009', kind: 'locality', records: 1 }] } }); return true;
    }
  });
  await page.getByRole('alert').filter({ hasText: 'addresses.json：資料內容不符' }).waitFor();
  bad = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ }).waitFor();
  assert.equal(requests.filter(url => url.endsWith('/addresses.json')).length, 2);
});

test('leaving a national address search discards its delayed region response', async t => {
  let release, started;
  const delayed = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  const { page } = await open(t, '#/', async (route, url) => {
    if (url.pathname === '/regions/10009010.json') { started(); await delayed; await route.continue(); return true; }
  });
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  await page.locator('header').getByRole('searchbox').fill('保竹70號');
  await page.locator('header').getByRole('button', { name: '搜尋', exact: true }).click();
  await requested;
  await page.goBack();
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  const response = page.waitForResponse(r => r.url().endsWith('/regions/10009010.json'));
  release();
  await response;
  await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).hash, '#/');
  assert.equal(await page.getByRole('heading', { name: '全國總覽', exact: true }).count(), 1);
});

test('normalized road candidates still match registered address spelling after entering a region', async t => {
  const intercept = await syntheticAssets(t, f => {
    for (const region of [f.a, f.b]) for (const row of region.addresses) row.street = row.street.replace('太平路', '台平路');
    for (const school of f.schools) school.address = school.address.replace('太平路', '台平路');
    f.rules = JSON.parse(JSON.stringify(f.rules).replaceAll('太平路', '台平路'));
  });
  const { page } = await open(t, '#/search?q=臺平路1號', intercept);
  await page.getByRole('link', { name: '合成縣乙：台平路', exact: true }).click();
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里B 台平路1號', exact: true }).waitFor();
});

test('source exclusions remain visible in prefix searches and do not hide valid same-text registrations', async t => {
  const { page } = await open(t, '#/search?q=荷苞厝58之3');
  await page.getByText('來源鄰別為 0，未收錄', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /查無已收錄的門牌/);
  const second = await open(t, '#/search?q=保竹70號', async (route, url) => {
    if (url.pathname === '/addresses.json') {
      const data = JSON.parse(fs.readFileSync('dist/addresses.json'));
      data.excludedAddresses.push({ ...data.excludedAddresses.find(e => e.regionCode === '10009070'), regionCode: '10009010', address: '保竹70號' });
      await route.fulfill({ json: data }); return true;
    }
  });
  await second.page.getByText('來源鄰別為 0，未收錄', { exact: true }).waitFor();
  await second.page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ }).waitFor();
});

test('overview county table reports snapshot totals, gaps and filters without adding visits', async t => {
  const { page } = await open(t);
  const table = page.getByRole('table', { name: '各縣市收錄狀態' });
  await table.waitFor();
  assert.match(await page.locator('main').innerText(), /22 縣市.*368 鄉鎮市區.*已收錄 352 鄉鎮市區/);
  assert.equal(await table.locator('tbody tr').count(), 22);
  assert.match(await table.getByRole('row').filter({ hasText: '連江縣' }).innerText(), /門牌資料未公開.*查無現行各校學區範圍/s);
  assert.match(await table.getByRole('row').filter({ hasText: '雲林縣' }).innerText(), /已收錄.*115/s);
  const visits = await page.evaluate(() => history.length);
  await page.getByLabel('收錄狀態', { exact: true }).selectOption('collected');
  await page.waitForURL(/status=collected/);
  assert.equal(await table.locator('tbody tr').count(), 20);
  await page.getByLabel('排序', { exact: true }).selectOption('name');
  await page.waitForURL(/sort=name/);
  assert.equal(await page.evaluate(() => history.length), visits);
  await page.reload();
  await table.waitFor();
  assert.equal(await table.locator('tbody tr').count(), 20);
});

test('overview table opens county and map opens town card, restores history and enters the selected region', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('button', { name: '雲林縣', exact: true }).click();
  await page.waitForURL(/county=10009$/);
  const towns = page.getByRole('region', { name: '雲林縣鄉鎮市區' });
  await page.getByRole('group', { name: '收錄地圖' }).getByRole('button', { name: '斗六市，已收錄', exact: true }).click();
  await page.waitForURL(/town=10009010/);
  const card = page.getByRole('region', { name: '鄉鎮市區說明' });
  await card.waitFor();
  assert.match(await card.innerText(), /40 村里.*835 登記里鄰.*56,579 筆/s);
  assert.match(await card.innerText(), /14 所國小.*5 所國中/s);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-09-01.*VILLAGE_NLSC_1151126/s);
  assert.equal(requests.filter(url => /\/regions\/|\/schools.json|\/villages.json|\/addresses.json/.test(url)).length, 0);
  await page.reload(); await card.waitFor();
  await page.goBack(); await towns.waitFor();
  assert.equal(await card.count(), 0);
  await page.goForward(); await card.waitFor();
  await card.getByRole('link', { name: '進入斗六市', exact: true }).click();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
});

test('overview map has keyboard county and town selection, uncollected reasons and no package requests', async t => {
  const { page, requests } = await open(t);
  const map = page.getByRole('group', { name: '收錄地圖' });
  const county = map.getByRole('button', { name: '雲林縣，已收錄', exact: true });
  await county.focus(); await page.keyboard.press('Enter');
  await page.waitForURL(/county=10009$/);
  const town = map.getByRole('button', { name: '斗六市，已收錄', exact: true });
  await town.focus(); await page.keyboard.press('Space');
  await page.getByRole('region', { name: '鄉鎮市區說明' }).waitFor();
  assert.equal(await town.getAttribute('aria-pressed'), 'true');
  const cardBox = await page.getByRole('region', { name: '鄉鎮市區說明' }).boundingBox();
  const coastBox = await map.getByRole('button', { name: '水林鄉，已收錄', exact: true }).boundingBox();
  assert.ok(coastBox.y + coastBox.height < cardBox.y, 'the card must not obscure selectable towns');
  await page.goto(origin + '/#/?county=09007&town=09007010');
  const card = page.getByRole('region', { name: '鄉鎮市區說明' });
  await card.waitFor();
  assert.match(await card.innerText(), /尚未收錄.*門牌資料未公開.*查無現行各校學區範圍/s);
  assert.equal(await card.getByRole('link').count(), 0);
  const islandCard = await card.boundingBox();
  for (const button of await map.getByRole('button').all()) {
    const box = await button.boundingBox();
    assert.ok(box.y + box.height < islandCard.y, 'island county zoom keeps every town above the card');
  }
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
});

test('overview navigation prompts search until a collected town is selected, then opens each angle', async t => {
  const { page } = await open(t);
  const nav = page.getByRole('navigation', { name: '總覽導覽' });
  await nav.waitFor();
  const count = await page.evaluate(() => history.length);
  await nav.getByRole('button', { name: '門牌', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByText('先搜尋，或在地圖、狀態表選擇已收錄的鄉鎮市區', { exact: true }).waitFor();
  assert.equal(await page.getByRole('searchbox').evaluate(el => el === document.activeElement), true);
  assert.equal(new URL(page.url()).hash, '#/');
  assert.equal(await page.evaluate(() => history.length), count);
  for (const [label, query] of [['學校', ''], ['門牌', '?lens=address'], ['村里', '?lens=area'], ['核對', '?lens=audit']]) {
    await page.goto(origin + '/#/?county=10009&town=10009010');
    await nav.getByRole('button', { name: label, exact: true }).click();
    await page.waitForURL('**/#/r/10009010' + query);
    await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  }
});

test('overview desktop uses blue coverage roles, selected outlines and table-map split with synthetic partial coverage', async t => {
  const { page } = await open(t, '#/', await syntheticAssets(t, () => {}, value => value, regions => regions.slice(0, 1)));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const table = page.getByRole('table', { name: '各縣市收錄狀態' });
  const map = page.getByRole('group', { name: '收錄地圖' });
  await table.waitFor();
  const partial = map.getByRole('button', { name: '合成縣，部分收錄', exact: true });
  const none = map.getByRole('button', { name: '臺北市，尚未收錄', exact: true });
  const fills = await Promise.all([partial.locator('path').last(), partial.locator('path').first(), none.locator('path').first()].map(node => node.evaluate(el => getComputedStyle(el).fill)));
  assert.equal(fills[0], 'rgb(28, 78, 143)');
  assert.notEqual(fills[1], fills[0]); assert.notEqual(fills[2], fills[1]);
  assert.ok(fills.every(fill => fill !== 'rgb(240, 179, 35)'));
  const tbox = await table.boundingBox(), mbox = await map.boundingBox();
  assert.ok(tbox.x + tbox.width <= mbox.x, 'table and map sit beside each other');
  await partial.focus();
  assert.notEqual(await partial.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.keyboard.press('Enter');
  const town = map.getByRole('button', { name: '甲，已收錄', exact: true });
  await town.focus(); await page.keyboard.press('Enter');
  await page.getByRole('region', { name: '鄉鎮市區說明' }).waitFor();
  assert.equal(await town.getAttribute('aria-pressed'), 'true');
  assert.equal(await town.locator('path').first().evaluate(el => getComputedStyle(el).stroke), 'rgb(240, 179, 35)');
  assert.match(await town.textContent(), /✓/);
});

test('overview column sorting is reversible, shareable and preserves keyboard focus without adding visits', async t => {
  const { page } = await open(t);
  const table = page.getByRole('table', { name: '各縣市收錄狀態' });
  await table.waitFor();
  const count = await page.evaluate(() => history.length);
  const sort = table.getByRole('button', { name: '依公告學年度排序', exact: true });
  await sort.focus(); await page.keyboard.press('Enter');
  await page.waitForURL(/sort=year/);
  assert.equal(await sort.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.waitForURL(/sort=-year/);
  // Taitung, Keelung and Tainan have published 116. Every other collected county sorts as 115 in ascending county code.
  assert.match(await table.locator('tbody tr').first().innerText(), /臺東縣[\s\S]*116/);
  assert.match(await table.locator('tbody tr').nth(1).innerText(), /基隆市[\s\S]*116/);
  assert.match(await table.locator('tbody tr').nth(2).innerText(), /臺南市[\s\S]*116/);
  assert.match(await table.locator('tbody tr').nth(3).innerText(), /金門縣/);
  assert.equal(await table.getByRole('columnheader', { name: '依公告學年度排序' }).getAttribute('aria-sort'), 'descending');
  assert.equal(await page.evaluate(() => history.length), count);
  await page.reload(); await table.waitFor();
  assert.match(await table.locator('tbody tr').first().innerText(), /臺東縣/);
  await page.getByLabel('收錄狀態', { exact: true }).focus();
  await page.getByLabel('收錄狀態', { exact: true }).selectOption('partial');
  await page.getByText('沒有符合收錄狀態的縣市', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('收錄狀態', { exact: true }).evaluate(el => el === document.activeElement), true);
});

test('overview rejects malformed coverage statistics and boundary coordinates, then retries', async t => {
  let bad = true;
  const { page } = await open(t, '#/?county=10009&town=10009010', async (route, url) => {
    if (url.pathname === '/coverage.json' && bad) {
      const payload = JSON.parse(fs.readFileSync('dist/coverage.json'));
      payload.regions.find(r => r.code === '10009010').statistics.records = -1;
      await route.fulfill({ json: payload }); return true;
    }
  });
  await page.getByRole('alert').filter({ hasText: 'coverage.json：資料內容不符' }).waitFor();
  bad = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByRole('region', { name: '鄉鎮市區說明' }).waitFor();
  const other = await open(t, '#/', async (route, url) => {
    if (url.pathname === '/boundaries/counties.json') {
      const payload = JSON.parse(fs.readFileSync('dist/boundaries/counties.json'));
      payload.counties[0].geometry.coordinates[0][0][0] = ['bad', 25];
      await route.fulfill({ json: payload }); return true;
    }
  });
  await other.page.getByRole('alert').filter({ hasText: 'boundaries/counties.json：資料內容不符' }).waitFor();
});

test('overview invalid selections return to defaults and excluded source records are absent from card totals', async t => {
  const { page, requests } = await open(t, '#/?status=collected&sort=-year&county=99999');
  await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/');
  assert.equal(await page.getByRole('table', { name: '各縣市收錄狀態' }).locator('tbody tr').count(), 22);
  for (const query of ['status=unknown', 'sort=unknown', 'list=unknown', 'list=schools']) {
    await page.goto(origin + '/#/?' + query);
    await page.getByText('連結中的項目在目前資料版本找不到', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, '#/');
  }
  await page.goto(origin + '/#/?county=10009&town=10009070');
  const card = page.getByRole('region', { name: '鄉鎮市區說明' }); await card.waitFor();
  assert.match(await card.innerText(), /收錄門牌 13,252 筆/);
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
});

test('overview search focus remains visible against the blue header', async t => {
  const { page } = await open(t);
  await page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  const search = page.getByRole('searchbox');
  await search.focus();
  const style = await search.evaluate(el => ({ outline: getComputedStyle(el).outlineColor, background: getComputedStyle(el.closest('header')).backgroundColor }));
  assert.ok(contrast(style.outline, style.background) >= 3, 'focus outline contrasts with the surrounding header');
});

test('mobile first screen exposes search and query angles without horizontal page scrolling', async t => {
  const { page } = await open(t);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const hash of ['#/', '#/search?q=文化', '#/r/10009010']) {
    await page.goto(origin + '/' + hash);
    await page.locator('main progress').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    const searchEntry = hash.startsWith('#/r/')
      ? page.getByRole('button', { name: '全國搜尋', exact: true })
      : page.locator('#national-query');
    const search = await searchEntry.boundingBox();
    assert.ok(search.y >= 0 && search.y + search.height < 844);
    const angles = page.getByRole('navigation', { name: hash === '#/' ? '總覽導覽' : '查詢角度', exact: true }).or(page.getByRole('tablist', { name: '查詢角度' }));
    await angles.waitFor();
    const box = await angles.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height < 844);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), hash + ' overflows');
    for (const target of await angles.locator('button, a').all()) {
      const rect = await target.boundingBox();
      assert.ok(rect.width >= 44 && rect.height >= 44, await target.innerText());
    }
    if (hash.startsWith('#/r/')) {
      const url = page.url();
      await searchEntry.press('Enter');
      const input = page.getByRole('search', { name: '全國搜尋', exact: true }).getByRole('searchbox');
      await input.waitFor();
      assert.equal(await input.evaluate(el => el === document.activeElement), true);
      assert.equal(page.url(), url);
      await searchEntry.press('Enter');
      await input.waitFor({ state: 'hidden' });
    }
  }
  await page.goto(origin + '/#/search?q=文化');
  await page.getByRole('navigation', { name: '查詢角度' }).getByRole('button', { name: '門牌' }).waitFor();
  const url = page.url(), count = await page.evaluate(() => history.length);
  await page.getByRole('navigation', { name: '查詢角度' }).getByRole('button', { name: '門牌' }).click();
  assert.equal(await page.locator('#national-query').evaluate(e => e === document.activeElement), true);
  assert.match(await page.locator('main').innerText(), /先搜尋，或在地圖、狀態表選擇已收錄的鄉鎮市區/);
  assert.equal(page.url(), url);
  assert.equal(await page.evaluate(() => history.length), count);
});

test('mobile bottom answer switches same-address candidates and collapses without losing query or history', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  await page.setViewportSize({ width: 390, height: 844 });
  const regionalSearch = page.getByLabel('區域內搜尋', { exact: true });
  const searchBounds = await regionalSearch.boundingBox();
  assert.ok(searchBounds.y >= 0 && searchBounds.y + searchBounds.height < 844, JSON.stringify(searchBounds));
  assert.equal(await regionalSearch.inputValue(), '太平路48號');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '中和里 太平路48號', exact: true }).press('Enter');
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  const doorplate = card.getByRole('group', { name: '門牌登記', exact: true });
  assert.equal(await doorplate.evaluate(el => el === document.activeElement), true);
  const bounds = await card.boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y < 500 && bounds.y + bounds.height <= 845, JSON.stringify(bounds));
  assert.match(await card.innerText(), /官方里界.*門牌登記.*推估鄰界，非官方界線/s);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-09-01/s);
  const candidates = card.getByRole('group', { name: '同點門牌候選' });
  await candidates.getByRole('button', { name: /四維里.*太平路48號/ }).click();
  await card.getByRole('group', { name: '門牌登記', exact: true }).filter({ hasText: '四維里' }).waitFor();
  const selectedURL = page.url();
  assert.equal(new URLSearchParams(new URL(selectedURL).hash.split('?')[1]).get('q'), '太平路48號');
  await page.reload();
  await card.getByRole('group', { name: '門牌登記', exact: true }).filter({ hasText: '四維里' }).waitFor();
  const count = await page.evaluate(() => history.length);
  await card.getByRole('button', { name: '回到地圖', exact: true }).click();
  assert.equal(await card.isVisible(), false);
  assert.equal(page.url(), selectedURL);
  assert.equal(await page.evaluate(() => history.length), count);
  await page.getByRole('button', { name: /展開門牌答案：四維里.*太平路48號/ }).click();
  assert.equal(await card.isVisible(), true);
  assert.equal(page.url(), selectedURL);
  await page.goBack();
  await card.getByRole('group', { name: '門牌登記', exact: true }).filter({ hasText: '中和里' }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), '太平路48號');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('mobile answer school actions preserve conditional results and offer grouped choices when primary is unknown', async t => {
  const { page } = await open(t, '#/r/99000010?lens=address', await syntheticAssets(t, conditionalRegion));
  await page.setViewportSize({ width: 390, height: 844 });
  await openDisclosure(page, '瀏覽本區門牌');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.getByText('國小公告原文', { exact: true }).click();
  assert.match(await card.innerText(), /國小依門牌判定.*來源 b-two/s);
  assert.match(await card.innerText(), /依學生條件.*男生.*女生/s);
  const direct = card.getByRole('button', { name: /^看合成乙國小學區$/ });
  await direct.click();
  await page.getByRole('region', { name: '學校卡', exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('school'), '990002');
  await page.goBack();
  await card.waitFor();
  await card.getByRole('button', { name: '學區里鄰一覽表', exact: true }).click();
  assert.equal(await card.isVisible(), false);
  const table = await page.getByRole('table', { name: '學區里鄰一覽表' }).boundingBox();
  assert.ok(table.y >= -1 && table.y < 844, JSON.stringify(table));
  await page.goto(origin + '/#/r/99000010?lens=address&site=300300_2700100~99000010001~1&addr=太平路4號');
  await card.getByText('公告未載明', { exact: false }).first().waitFor();
  const before = page.url(), count = await page.evaluate(() => history.length);
  await card.getByRole('button', { name: '看學區地圖', exact: true }).click();
  const choices = card.getByRole('group', { name: '選擇學校學區' });
  assert.match(await choices.innerText(), /國中.*依學生條件.*男生.*女生/s);
  assert.doesNotMatch(await choices.innerText(), /公告未載明/);
  assert.equal(page.url(), before);
  assert.equal(await page.evaluate(() => history.length), count);
  await choices.getByRole('button', { name: '合成女生國中', exact: true }).click();
  await page.getByRole('region', { name: '學校卡', exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('school'), '990004');
});

test('mobile selected address leaves the map visible and query options remain reachable', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '中和里 太平路48號', exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  const map = await page.getByLabel('區域地圖', { exact: true }).boundingBox();
  const answer = await card.boundingBox();
  assert.ok(map.y >= 0 && map.y + 80 < answer.y, JSON.stringify({ map, answer }));
  await card.getByRole('button', { name: '回到地圖', exact: true }).click();
  await page.getByLabel('區域內搜尋', { exact: true }).fill('文化里');
  await page.getByRole('button', { name: '搜尋區域', exact: true }).click();
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('q') === '文化里');
  assert.equal(await page.getByLabel('區域內搜尋', { exact: true }).inputValue(), '文化里');
});

test('mobile widths keep touch controls usable and overview town navigation retains its route contract', async t => {
  const { page } = await open(t);
  for (const width of [320, 860]) {
    await page.setViewportSize({ width, height: 844 });
    for (const hash of ['#/', '#/search?q=臺北市', '#/r/10009010?lens=address&q=太平路48號']) {
      await page.goto(origin + '/' + hash);
      await page.locator('main progress').waitFor({ state: 'detached' });
      await page.evaluate(() => document.fonts.ready);
      const small = await page.locator('button, a, input, select, summary').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => {
        const target = node.matches('input[type=checkbox]') ? node.closest('label') : node;
        const rect = target.getBoundingClientRect();
        return { text: node.textContent || node.getAttribute('aria-label'), width: rect.width, height: rect.height };
      }).filter(rect => rect.width < 44 || rect.height < 44));
      assert.deepEqual(small, [], `${width}: ${hash}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: ${hash}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/#/?county=10009&town=10009010');
  await page.getByRole('region', { name: '鄉鎮市區說明' }).waitFor();
  await page.getByRole('navigation', { name: '總覽導覽' }).getByRole('button', { name: '門牌', exact: true }).click();
  await page.getByRole('tab', { name: '查門牌', exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('lens'), 'address');
  await page.goBack();
  await page.getByRole('region', { name: '鄉鎮市區說明' }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('town'), '10009010');
});

test('mobile same-position map pick waits for an explicit address before showing school actions', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號');
  await page.setViewportSize({ width: 390, height: 844 });
  const map = page.getByLabel('區域地圖', { exact: true });
  await map.waitFor();
  const box = await map.boundingBox();
  await map.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.getByText('請選擇同點門牌', { exact: true }).waitFor();
  assert.equal(await card.getByRole('button', { name: /^看.*學區/ }).count(), 0);
  assert.equal(await card.getByRole('group', { name: '門牌登記', exact: true }).count(), 0);
  await card.getByRole('button', { name: /中和里.*太平路48號/ }).click();
  await card.getByRole('button', { name: '看鎮西國小學區', exact: true }).waitFor();
});

test('mobile wrapped tables keep each value visibly associated with its column name', async t => {
  const { page } = await open(t);
  await page.setViewportSize({ width: 390, height: 844 });
  const coverage = page.getByRole('table', { name: '各縣市收錄狀態' });
  await coverage.waitFor();
  assert.equal(await coverage.locator('td').nth(2).evaluate(el => getComputedStyle(el, '::before').content), '"公告學年度"');
  await page.goto(origin + '/#/r/10009010?v=10009010031&n=1');
  const ledger = await openLedger(page);
  assert.equal(await ledger.locator('td').nth(4).evaluate(el => getComputedStyle(el, '::before').content), '"整鄰門牌"');
  assert.equal(await ledger.locator('td').nth(6).evaluate(el => getComputedStyle(el, '::before').content), '"待核對"');
});

test('mobile free district offers every school by level and clickable answer names add a visit', async t => {
  const intercept = await syntheticAssets(t, f => {
    const free = { ...f.rules.entries[0].statements[0], schools: ['990001', '990002', '990004'], label: '三校自由學區' };
    f.rules.entries[0].statements[0] = free;
    f.rules.entries[1].statements.push({ ...free, id: 'free-two' });
    f.schools.push({ ...f.schools[0], code: '990004', name: '合成丙國小' });
    f.rules.entries.push({ rowId: 'P3', schoolCode: '990004', level: 'primary', regionCode: '99000010', notes: [], omitted: [], statements: [{ ...free, id: 'free-three' }] });
  });
  const { page } = await open(t, '#/r/99000010?lens=address&site=300100_2700100~99000010001~1&addr=太平路1號', intercept);
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  assert.match(await card.innerText(), /三校自由學區/);
  const original = page.url(), visits = await page.evaluate(() => history.length);
  await card.getByRole('button', { name: '合成乙國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡', exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('school'), '990002');
  assert.equal(await page.evaluate(() => history.length), visits + 1);
  await page.goBack();
  await card.waitFor();
  assert.equal(page.url(), original);
  await card.getByRole('button', { name: '看學區地圖', exact: true }).click();
  const choices = card.getByRole('group', { name: '選擇學校學區' });
  assert.match(await choices.innerText(), /國小.*自由學區.*合成甲國小.*合成乙國小.*合成丙國小.*國中/s);
  for (const target of await card.locator('button, summary').all()) {
    if (!await target.isVisible()) continue;
    const rect = await target.boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44);
  }
});

test('mobile query filters stay expanded and keep keyboard focus after a selection', async t => {
  const { page } = await open(t, '#/r/10009010?lens=area');
  await page.setViewportSize({ width: 390, height: 844 });
  await openDisclosure(page, '進階條件');
  const village = page.getByRole('combobox', { name: '村里', exact: true });
  await village.focus();
  await village.selectOption({ label: '文化里' });
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('v') === '10009010039');
  assert.equal(await village.isVisible(), true);
  assert.equal(await village.evaluate(el => el === document.activeElement), true);
  assert.equal(await village.evaluate(el => el.closest('details').open), true);
  await page.getByLabel('鄰', { exact: true }).selectOption('1');
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('n') === '1');
});

test('CSV missing cross-region result uses announcement-not-specified for both result and type', async t => {
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path.startsWith('/school-districts/')) payload.schools = payload.schools.filter(s => s.level === 'primary');
    if (path === '/regions/99000020.json') {
      payload.districts['99000020001/1'].junior = { kind: 'pending', label: '公告未載明', schools: [], sources: [] };
      payload.districts['99000020001/1'].junior.announcementGap = { id: 'missing-junior', pages: [1], reason: '合成缺漏', expectedRecords: 4 };
    }
    return payload;
  });
  const { page } = await open(t, '#/r/99000010?school=990001', intercept);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('region', { name: '學校卡', exact: true }).getByRole('button', { name: '下載 CSV', exact: true }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  const row = csv.split('\r\n').find(line => line.includes('村里B'));
  assert.match(row, /公告未載明,公告未載明/);
});

test('student branches without selected-school membership do not become pending addresses', async t => {
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/regions/99000010.json') payload.districts['99000010001/1'].primary = {
      kind: 'byStudent', schools: ['990001', '990002'], label: '依學生條件',
      branches: [{ condition: { kind: 'student', gender: 'male' }, result: { kind: 'single', schools: ['990002'], label: '合成乙' } }],
    };
    return payload;
  });
  const { page } = await open(t, '#/r/99000010?school=990001&v=99000010001&n=1', intercept);
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  await chooseLens(page, '查門牌');
  const list = page.getByLabel('門牌清單', { exact: true });
  await list.waitFor();
  assert.equal(await list.getByRole('button').count(), 0);
});

test('missing address branch is reported with region and address context instead of a rendering exception', async t => {
  const intercept = await syntheticAssets(t, conditionalRegion, (payload, path) => {
    if (path === '/regions/99000010.json') payload.addressDistricts = {};
    return payload;
  });
  const { page } = await open(t, '#/r/99000010', intercept);
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /99000010 .* primary: missing address branch/);
});

test('hierarchical county list enters towns directly and school tab lazily loads announcement metadata', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('table', { name: '各縣市收錄狀態' }).getByRole('button', { name: '雲林縣', exact: true }).click();
  const visits = await page.evaluate(() => history.length);
  const towns = page.getByRole('region', { name: '雲林縣鄉鎮市區' });
  await towns.getByRole('searchbox', { name: '篩選鄉鎮市區' }).fill('斗六');
  assert.equal(await towns.getByRole('link', { name: '斗六市', exact: true }).count(), 1);
  assert.equal(requests.filter(url => /\/announcements\/|\/schools.json|\/regions\//.test(url)).length, 0);
  await page.getByRole('tab', { name: /^學校/ }).click();
  await page.getByRole('region', { name: '縣市學校' }).getByRole('button', { name: '鎮東國小', exact: true }).waitFor();
  assert.match(page.url(), /list=schools/);
  assert.equal(await page.evaluate(() => history.length), visits);
  assert.equal(requests.filter(url => /\/announcements\//.test(url)).length, 1);
  assert.equal(requests.filter(url => /\/schools.json|\/regions\//.test(url)).length, 0);
  await page.getByRole('region', { name: '縣市學校' }).getByRole('button', { name: '鎮東國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.match(page.url(), /r\/10009010\?school=094602/);
  assert.equal(requests.filter(url => /\/schools.json/.test(url)).length, 0);
  await page.goBack();
  await page.getByRole('tab', { name: /^學校/, selected: true }).waitFor();
  await page.getByRole('tab', { name: /^鄉鎮市/ }).click();
  await towns.getByRole('link', { name: '斗六市', exact: true }).click();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
});

test('hierarchical breadcrumbs filter peers, restore Escape focus and preserve navigation history', async t => {
  const { page, requests } = await open(t, '#/?county=10009');
  const crumbs = page.getByRole('navigation', { name: '目前位置' });
  const county = crumbs.getByRole('button', { name: '雲林縣', exact: true });
  await county.waitFor();
  assert.equal(await crumbs.getByRole('link', { name: '上一層：全國', exact: true }).count(), 0);
  await county.focus(); await page.keyboard.press('Enter');
  const popup = page.getByRole('dialog', { name: '切換縣市' });
  await page.keyboard.press('ArrowUp');
  assert.equal(await popup.getByRole('link').last().evaluate(el => el === document.activeElement), true);
  await popup.getByRole('searchbox').fill('連江');
  assert.equal(await popup.getByRole('link').count(), 1);
  assert.match(await popup.innerText(), /尚未收錄/);
  await page.keyboard.press('Escape');
  assert.equal(await county.evaluate(el => el === document.activeElement), true);
  await county.press('Space');
  await page.keyboard.press('ArrowDown');
  assert.equal(await popup.getByRole('link').first().evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Escape');
  await page.getByRole('region', { name: '雲林縣鄉鎮市區' }).getByRole('link', { name: '斗六市', exact: true }).click();
  await crumbs.getByRole('button', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await crumbs.locator('[aria-current=page]').innerText(), '斗六市');
  assert.equal(requests.filter(url => /\/schools.json/.test(url)).length, 0);
  await page.goBack(); await county.waitFor();
  await page.goForward(); await crumbs.getByRole('button', { name: '斗六市', exact: true }).waitFor();
});

test('hierarchical regional school and village lists filter locally and select neighborhoods with visits', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  const schools = page.getByRole('region', { name: '區域學校' });
  await schools.getByRole('searchbox', { name: '篩選學校' }).fill('鎮東');
  assert.equal(await schools.locator('.school-choice:visible').count(), 1);
  assert.match(await schools.innerText(), /100 里鄰/);
  const visits = await page.evaluate(() => history.length);
  await schools.getByRole('button', { name: '鎮東國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  assert.equal(await page.evaluate(() => history.length), visits + 1);
  await page.getByRole('tab', { name: '看村里', exact: true }).click();
  const villages = page.getByRole('region', { name: '區域村里' });
  await villages.getByRole('searchbox').fill('文化');
  assert.match(await villages.innerText(), /21 鄰/);
  await villages.getByRole('button', { name: '文化里', exact: true }).click();
  await page.getByRole('group', { name: '文化里鄰別' }).getByRole('button', { name: '1 鄰', exact: true }).click();
  await page.waitForURL(/n=1/);
  assert.equal(await page.evaluate(() => history.length), visits + 4);
  const crumbs = page.getByRole('navigation', { name: '目前位置' });
  assert.equal(await crumbs.locator('[aria-current=page]').innerText(), '1 鄰');
  await page.goBack();
  await crumbs.getByRole('button', { name: '文化里', exact: true }).waitFor();
  await page.waitForFunction(() => !new URLSearchParams(location.hash.split('?')[1]).has('n'));
  assert.equal(requests.filter(url => /\/(schools|villages|addresses).json$/.test(url)).length, 0);
});

test('Wenhua neighborhood selection shows both announced school levels and opens its registered addresses', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseLens(page, '看村里');
  const villages = page.getByRole('region', { name: '區域村里', exact: true });
  await villages.getByRole('searchbox', { name: '篩選村里', exact: true }).fill('文化');
  await villages.getByRole('button', { name: '文化里', exact: true }).click();
  await villages.getByRole('group', { name: '文化里鄰別', exact: true }).getByRole('button', { name: '1 鄰', exact: true }).click();

  const district = page.getByRole('region', { name: '該鄰公告學區', exact: true });
  await district.getByRole('heading', { name: '文化里第 1 鄰公告學區', exact: true }).waitFor();
  assert.match(await district.innerText(), /國小\s+鎮東國小\s+國中\s+斗六國中/);
  await district.getByRole('button', { name: '查本鄰門牌', exact: true }).click();
  await page.getByRole('tabpanel', { name: '查門牌', exact: true }).waitFor();
  await page.getByText('59 筆門牌 · 5 個位置', { exact: true }).waitFor();
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(params.get('v'), '10009010039');
  assert.equal(params.get('n'), '1');

  const addresses = page.getByLabel('門牌清單', { exact: true });
  await addresses.getByRole('button', { name: '文化里 文化路180號', exact: true }).click();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  await answer.getByRole('group', { name: '門牌登記', exact: true }).waitFor();
  assert.match(await answer.innerText(), /門牌登記：文化里第 1 鄰/);
});

test('hierarchical mobile navigation keeps current level, parent and local lists below query angles', async t => {
  const { page, requests } = await open(t, '#/r/10009010');
  await page.setViewportSize({ width: 390, height: 844 });
  const crumbs = page.getByRole('navigation', { name: '目前位置' });
  await crumbs.getByRole('button', { name: '斗六市', exact: true }).waitFor();
  assert.equal(await crumbs.getByRole('button').count(), 1);
  await crumbs.getByRole('link', { name: '上一層：雲林縣' }).waitFor();
  const list = page.getByRole('region', { name: '區域學校' });
  await list.getByRole('searchbox', { name: '篩選學校' }).waitFor();
  const angles = await page.getByRole('tablist', { name: '查詢角度' }).boundingBox();
  const listBox = await list.boundingBox();
  assert.ok(listBox.y >= angles.y + angles.height);
  assert.ok(listBox.y < (await page.getByLabel('區域地圖', { exact: true }).boundingBox()).y);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const target of await crumbs.locator('button, a').all()) {
    if (!await target.isVisible()) continue;
    const box = await target.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
  }
  await crumbs.getByRole('button', { name: '斗六市', exact: true }).click();
  const popup = page.getByRole('dialog', { name: '切換鄉鎮市區' });
  await popup.getByRole('searchbox').fill('斗南');
  const box = await popup.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 390);
  await popup.getByRole('link', { name: '斗南鎮', exact: true }).click();
  await page.getByRole('heading', { name: '斗南鎮', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/schools.json/.test(url)).length, 0);
});

test('hierarchical county school totals remain known after returning to township tab without refetching', async t => {
  const { page, requests } = await open(t, '#/?county=10009');
  await page.getByRole('tab', { name: '學校', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/announcements\//.test(url)).length, 0);
  await page.getByRole('tab', { name: '學校', exact: true }).click();
  await page.getByRole('tab', { name: /^學校 \d+$/ }).waitFor();
  const label = await page.getByRole('tab', { name: /^學校 \d+$/ }).getAttribute('aria-label');
  await page.getByRole('tab', { name: /^鄉鎮市/ }).click();
  await page.getByRole('region', { name: '雲林縣鄉鎮市區' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: label, exact: true }).count(), 1);
  assert.equal(requests.filter(url => /\/announcements\//.test(url)).length, 1);
});

test('hierarchical township rows highlight the map on hover and keyboard focus without navigation', async t => {
  const { page, requests } = await open(t, '#/?county=10009');
  const link = page.getByRole('region', { name: '雲林縣鄉鎮市區' }).getByRole('link', { name: '斗六市', exact: true });
  const shape = page.getByRole('group', { name: '收錄地圖' }).getByRole('button', { name: '斗六市，已收錄' }).locator('.coverage-shape');
  await link.waitFor();
  const before = await shape.evaluate(el => getComputedStyle(el).strokeWidth);
  const url = page.url(), visits = await page.evaluate(() => history.length);
  await link.hover();
  assert.notEqual(await shape.evaluate(el => getComputedStyle(el).strokeWidth), before);
  await page.mouse.move(0, 0);
  assert.equal(await shape.evaluate(el => getComputedStyle(el).strokeWidth), before);
  await link.focus();
  assert.notEqual(await shape.evaluate(el => getComputedStyle(el).strokeWidth), before);
  assert.equal(page.url(), url); assert.equal(await page.evaluate(() => history.length), visits);
  assert.equal(requests.filter(url => /\/regions\/|\/announcements\/|\/schools.json/.test(url)).length, 0);
});

test('hierarchical county school navigation falls back to the most collected district neighborhoods', async t => {
  const intercept = await syntheticAssets(t, () => {}, value => value, regions => regions.slice(0, 1));
  const { page, requests } = await open(t, '#/?county=99000&list=schools', intercept);
  const list = page.getByRole('region', { name: '縣市學校' });
  await list.getByRole('button', { name: '合成國中', exact: true }).click();
  await page.waitForURL(/r\/99000010\?school=990003/);
  await page.getByRole('heading', { name: '甲', exact: true }).waitFor();
  assert.match(page.url(), /r\/99000010\?school=990003/);
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
  assert.equal(requests.filter(url => /\/schools.json/.test(url)).length, 0);
});

test('hierarchical county school summary failure retries and leaving a delayed tab cannot replace the newer view', async t => {
  let bad = true;
  const { page, requests } = await open(t, '#/?county=10009', async (route, url) => {
    if (url.pathname.startsWith('/announcements/') && bad) { await route.fulfill({ status: 503, body: 'Unavailable' }); return true; }
  });
  await page.getByRole('tab', { name: '學校', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'HTTP 503' }).waitFor();
  bad = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await page.getByRole('region', { name: '縣市學校' }).waitFor();
  assert.equal(requests.filter(url => /\/announcements\//.test(url)).length, 2);
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { started = resolve; });
  const delayed = await open(t, '#/?county=10009', async (route, url) => {
    if (url.pathname.startsWith('/announcements/')) { started(); await gate; await route.continue(); return true; }
  });
  t.after(() => release());
  await delayed.page.getByRole('tab', { name: '學校', exact: true }).click();
  await requested;
  await delayed.page.getByRole('link', { name: '全國總覽', exact: true }).click();
  await delayed.page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor();
  const response = delayed.page.waitForResponse(r => r.url().includes('/announcements/'));
  release(); await response;
  await delayed.page.waitForLoadState('networkidle');
  assert.equal(new URL(delayed.page.url()).hash, '#/');
  assert.equal(await delayed.page.getByRole('region', { name: '縣市學校' }).count(), 0);
});

test('hierarchical school and village peer pickers keep focus and use only the loaded region metadata', async t => {
  const { page, requests } = await open(t, '#/r/10009010?school=094602');
  const crumbs = page.getByRole('navigation', { name: '目前位置' });
  await crumbs.getByRole('button', { name: '鎮東國小', exact: true }).click();
  let popup = page.getByRole('dialog', { name: '切換學校' });
  await popup.getByRole('searchbox').fill('石榴國小');
  await popup.getByRole('button', { name: '石榴國小', exact: true }).click();
  await page.getByRole('region', { name: '學校卡' }).getByRole('heading', { name: '石榴國小', exact: true }).waitFor();
  assert.equal(await crumbs.getByRole('button', { name: '石榴國小', exact: true }).evaluate(el => el === document.activeElement), true);
  await page.getByRole('tab', { name: '看村里', exact: true }).click();
  await page.getByRole('region', { name: '區域村里' }).getByRole('button', { name: '文化里', exact: true }).click();
  await crumbs.getByRole('button', { name: '文化里', exact: true }).click();
  popup = page.getByRole('dialog', { name: '切換村里' });
  await popup.getByRole('searchbox').fill('社口');
  await popup.getByRole('button', { name: '社口里', exact: true }).click();
  await page.getByRole('group', { name: '社口里鄰別' }).getByRole('button', { name: '12 鄰', exact: true }).click();
  await crumbs.getByRole('button', { name: '12 鄰', exact: true }).click();
  popup = page.getByRole('dialog', { name: '切換鄰' });
  await popup.getByRole('searchbox').fill('11 鄰');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await page.waitForURL(/n=11/);
  assert.equal(await crumbs.locator('[aria-current=page]').innerText(), '11 鄰');
  assert.equal(requests.filter(url => /\/(schools|villages|addresses).json$/.test(url)).length, 0);
});

test('hierarchical navigation text, placeholders and keyboard focus meet doorplate contrast roles', async t => {
  const { page } = await open(t, '#/?county=10009&list=schools');
  const list = page.getByRole('region', { name: '縣市學校' });
  await list.waitFor();
  const input = list.getByRole('searchbox');
  await input.focus();
  const styles = await input.evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor,
    placeholder: getComputedStyle(el, '::placeholder').color, outline: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth }));
  assert.ok(contrast(styles.color, styles.background) >= 4.5);
  assert.ok(contrast(styles.placeholder, styles.background) >= 4.5);
  assert.ok(contrast(styles.outline, styles.background) >= 3 && parseFloat(styles.width) >= 3);
  const colors = await list.locator('.navigation-meta').evaluateAll(nodes => [...new Set(nodes.map(el => getComputedStyle(el).color))]);
  for (const color of colors) assert.ok(contrast(color, 'rgb(255,255,255)') >= 4.5);
  const county = page.getByRole('navigation', { name: '目前位置' }).getByRole('button', { name: '雲林縣', exact: true });
  await county.focus(); await county.press('Enter');
  const popup = page.getByRole('dialog', { name: '切換縣市' });
  const focused = popup.getByRole('searchbox');
  assert.equal(await focused.evaluate(el => el === document.activeElement), true);
  const focus = await focused.evaluate(el => ({ color: getComputedStyle(el).outlineColor, bg: getComputedStyle(el.closest('[popover]')).backgroundColor }));
  assert.ok(contrast(focus.color, focus.bg) >= 3);
  assert.equal(await popup.locator('[aria-current=true] svg').count(), 1);
});

// Observe browser gestures and the renderer's public performance entries, never its state.
test('map drag defers full painting and returns to exactly the same settled pixels', async t => {
  const { page } = await open(t, '#/r/10009010?layers=area,dots,marks,pins');
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const before = await canvas.evaluate(el => el.toDataURL());
  const route = page.url(), historyLength = await page.evaluate(() => history.length);
  assert.ok(await page.evaluate(() => performance.getEntriesByName('region-map:paint').length) > 0);
  await page.evaluate(() => performance.clearMeasures('region-map:paint'));
  const box = await canvas.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // A wheel idle timeout must not discard the bitmap while the pointer is held.
  await canvas.evaluate(el => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
  });
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => performance.getEntriesByName('region-map:paint').length), 0);
  for (let i = 1; i <= 20; i++) await page.mouse.move(x + i * 4, y + i * 2);
  const paints = await page.evaluate(() => performance.getEntriesByName('region-map:paint').length);
  // Return while still holding the pointer: final coordinates equal the original exactly.
  await page.mouse.move(x, y);
  // A browser pointercancel ends a drag without treating this as a click.
  await canvas.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  assert.equal(await canvas.evaluate(el => el.toDataURL()), before, 'settled pixels retain original strokes, stripes and labels');
  assert.equal(page.url(), route);
  assert.equal(await page.evaluate(() => history.length), historyLength);
  assert.ok(paints <= 2, `${paints} full paints during twenty pointer moves`);
});

test('map wheel bursts paint once after settling and zoom buttons retain the final pixels', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&layers=area,dots,marks,pins');
  const canvas = page.getByLabel('區域地圖', { exact: true });
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const before = await canvas.evaluate(el => el.toDataURL());
  const route = page.url(), historyLength = await page.evaluate(() => history.length);
  await page.evaluate(() => performance.clearMeasures('region-map:paint'));
  // Same-frame wheel bursts exercise coalescing independently of machine speed.
  await canvas.evaluate(el => {
    for (let i = 0; i < 10; i++) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    }
  });
  assert.equal(await page.evaluate(() => performance.getEntriesByName('region-map:paint').length), 0);
  await page.waitForFunction(() => performance.getEntriesByName('region-map:paint').length === 1);
  assert.equal(await canvas.evaluate(el => el.toDataURL()), before);
  await page.getByRole('button', { name: '放大', exact: true }).click();
  assert.notEqual(await canvas.evaluate(el => el.toDataURL()), before);
  await page.getByRole('button', { name: '縮小', exact: true }).click();
  assert.equal(await canvas.evaluate(el => el.toDataURL()), before);
  assert.equal(page.url(), route);
  assert.equal(await page.evaluate(() => history.length), historyLength);
});

test('navigation rows use the full line with aligned metadata in every hierarchy list', async t => {
  const { page } = await open(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [hash, scope, role, name] of [
    ['#/?county=10009', '雲林縣鄉鎮市區', 'link', '斗六市'],
    ['#/?county=10009&list=schools', '縣市學校', 'button', '鎮東國小'],
    ['#/r/10009010?school=094602', '區域學校', 'button', '鎮東國小'],
    ['#/r/10009010?lens=area&v=10009010039', '區域村里', 'button', '文化里'],
  ]) {
    await page.goto(origin + '/' + hash);
    if (scope === '區域學校') {
      await page.getByRole('region', { name: '學校卡' }).waitFor();
      await openSchoolChooser(page);
    }
    const choice = page.getByRole('region', { name: scope }).getByRole(role, { name, exact: true });
    await choice.waitFor();
    const size = await choice.evaluate(el => ({ width: el.getBoundingClientRect().width, parent: el.parentElement.getBoundingClientRect().width, height: el.getBoundingClientRect().height }));
    assert.ok(size.width >= size.parent * .95 && size.height >= 44, `${scope}: ${JSON.stringify(size)}`);
    const parts = await choice.locator('.navigation-title, .navigation-meta').evaluateAll(nodes => nodes.map(el => ({ y: el.getBoundingClientRect().y, height: el.getBoundingClientRect().height })));
    assert.equal(parts.length, 2);
    assert.ok(Math.abs(parts[0].y + parts[0].height / 2 - parts[1].y - parts[1].height / 2) < 2, scope);
    const heading = page.getByRole('region', { name: scope }).locator('.navigation-group > h3').first();
    if (await heading.count()) {
      assert.equal(await heading.evaluate(el => getComputedStyle(el).position), 'sticky');
      assert.equal(await heading.evaluate(el => getComputedStyle(el).color), 'rgb(20, 58, 108)');
      const list = heading.locator('xpath=../..');
      await list.evaluate(el => { el.scrollTop = 100; });
      const headingBox = await heading.boundingBox();
      const listBox = await list.boundingBox();
      const stickyTop = await heading.evaluate(el => parseFloat(getComputedStyle(el).top));
      const listPadding = await list.evaluate(el => parseFloat(getComputedStyle(el).paddingTop));
      assert.ok(await list.evaluate(el => el.scrollTop) > 0, scope);
      assert.ok(Math.abs(headingBox.y - listBox.y - stickyTop - listPadding) < 2, JSON.stringify({ scope, headingBox, listBox }));
    }
  }
  await page.getByRole('navigation', { name: '目前位置' }).getByRole('button', { name: '文化里', exact: true }).click();
  const current = page.getByRole('dialog', { name: '切換村里' }).getByRole('button', { name: '文化里', exact: true });
  const popupWidth = await current.evaluate(el => ({ row: el.getBoundingClientRect().width, parent: el.parentElement.getBoundingClientRect().width }));
  assert.ok(popupWidth.row >= popupWidth.parent * .95);
  assert.equal(await current.getAttribute('aria-current'), 'true');
  assert.equal(await current.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(240, 179, 35)');
});

test('selected village and its neighborhood choices are revealed and lists grow with viewport space', async t => {
  const { page } = await open(t);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + '/#/r/10009010?lens=area&v=10009010039');
    const selected = page.getByRole('region', { name: '區域村里' }).getByRole('button', { name: '文化里', exact: true });
    await selected.waitFor();
    await page.waitForFunction(() => {
      const choice = document.querySelector('[aria-label="區域村里"] [aria-current=true]');
      if (!choice) return false;
      const row = choice.getBoundingClientRect(), list = choice.closest('.navigation-rows').getBoundingClientRect();
      return row.y >= list.y && row.bottom <= Math.min(list.bottom, innerHeight);
    });
    const neighbor = await page.getByRole('group', { name: '文化里鄰別' }).getByRole('button', { name: '1 鄰', exact: true }).boundingBox();
    assert.ok(neighbor.y >= 0 && neighbor.y + neighbor.height <= 900);
  }
  await page.goto(origin + '/#/?county=10009&list=schools');
  const list = page.getByRole('region', { name: '縣市學校' }).locator('.navigation-rows');
  await list.waitFor();
  const small = (await list.boundingBox()).height;
  await page.setViewportSize({ width: 390, height: 1100 });
  await page.waitForFunction(() => document.querySelector('[aria-label="縣市學校"] .navigation-rows').getBoundingClientRect().height > 400);
  assert.ok((await list.boundingBox()).height >= small + 180);
});

test('breadcrumb picker keeps its final choice reachable after resizing to a short landscape viewport', async t => {
  const { page } = await open(t, '#/r/10009010');
  const button = page.getByRole('navigation', { name: '目前位置' }).getByRole('button', { name: '斗六市', exact: true });
  await page.setViewportSize({ width: 568, height: 320 });
  await button.click();
  const popup = page.getByRole('dialog', { name: '切換鄉鎮市區' });
  const options = popup.locator('.navigation-choice');
  await options.first().waitFor();
  await page.setViewportSize({ width: 568, height: 300 });
  await page.setViewportSize({ width: 568, height: 320 });
  await popup.locator('.navigation-rows').evaluate(el => { el.scrollTop = el.scrollHeight; });
  const last = options.last();
  assert.ok(await last.evaluate(el => {
    const row = el.getBoundingClientRect();
    const list = el.closest('.navigation-rows').getBoundingClientRect();
    const dialog = el.closest('[popover]').getBoundingClientRect();
    return row.top >= Math.max(list.top, dialog.top, 0) && row.bottom <= Math.min(list.bottom, dialog.bottom, innerHeight);
  }));
  await popup.getByRole('searchbox').press('ArrowUp');
  assert.equal(await last.evaluate(el => el === document.activeElement), true);
  await last.press('Escape');
  assert.equal(await button.evaluate(el => el === document.activeElement), true);
});

test('narrow county school rows show the complete school name and announcement reasons', async t => {
  const longName = '財團法人私立附設實驗教育學校國民中學部';
  const reasons = ['公告範圍有部分行政村里無法對應到官方村里名稱', '需要依公告道路條件判斷學生所屬學區'];
  const intercept = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path.startsWith('/announcements/')) {
      const school = payload.schools.find(s => s.code === '990003');
      school.shortName = longName;
      school.completeness = { ...school.completeness, label: '不完整', reasons };
    }
    return payload;
  });
  const { page } = await open(t, '#/?county=99000&list=schools', intercept);
  const button = page.getByRole('region', { name: '縣市學校' }).getByRole('button', { name: longName, exact: true });
  await button.waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 640 });
    const spans = await button.locator('.navigation-title, .navigation-meta').evaluateAll(nodes => nodes.map(el => ({
      text: el.textContent, fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      wraps: getComputedStyle(el).whiteSpace === 'normal',
    })));
    assert.deepEqual(spans.map(span => span.text), [longName, '國中 · 公告範圍不完整：' + reasons.join('；')]);
    assert.ok(spans.every(span => span.fits && span.wraps), width);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

test('county school lookup replaces a failure and keeps one fallback card across repeated activation', async t => {
  let fail = true;
  const assets = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/coverage.json') for (const region of payload.regions) if (region.code === '99000020') {
      delete region.package;
      region.status = 'uncollected';
    }
    if (path.startsWith('/school-districts/')) payload.schools = [];
    return payload;
  });
  const { page, requests } = await open(t, '#/?county=99000&list=schools', async (route, url) => {
    if (fail && url.pathname.startsWith('/school-districts/')) {
      await route.fulfill({ status: 503, body: 'Unavailable' });
      return true;
    }
    return assets(route, url);
  });
  const list = page.getByRole('region', { name: '縣市學校' });
  const button = list.getByRole('button', { name: '合成國中', exact: true });
  await button.click();
  await list.getByRole('alert').filter({ hasText: 'HTTP 503' }).waitFor();
  fail = false;
  await button.click();
  const card = list.getByRole('region', { name: '學校卡', exact: true });
  await card.waitFor();
  await button.click();
  assert.equal(await card.count(), 1);
  assert.equal(await card.getByRole('status').count(), 1);
  assert.match(await card.getByRole('status').innerText(), /目前沒有已收錄的學區里鄰/);
  assert.equal(await card.getByRole('status').evaluate(el => el === document.activeElement), true);
  assert.equal(await card.locator('a').count(), 1);
  assert.equal(await list.getByRole('alert').count(), 0);
  assert.equal(requests.filter(url => url.includes('/school-districts/')).length, 2);
});

test('mobile school selection keeps a direct county return alongside the breadcrumb parent', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602');
  await page.setViewportSize({ width: 390, height: 844 });
  const crumbs = page.getByRole('navigation', { name: '目前位置' });
  await crumbs.getByRole('link', { name: '上一層：斗六市' }).waitFor();
  await page.getByRole('link', { name: '雲林縣', exact: true }).click();
  await page.getByRole('region', { name: '雲林縣鄉鎮市區' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/?county=10009');
});

test('desktop school list selection and reselection focus the school summary with the map in view', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.setViewportSize({ width: 1440, height: 900 });
  const list = page.getByRole('region', { name: '區域學校' });
  const card = page.getByRole('region', { name: '學校卡', exact: true });
  const map = page.getByLabel('區域地圖', { exact: true });
  for (const [name, keyboard] of [['鎮東國小', false], ['石榴國小', true]]) {
    await openSchoolChooser(page);
    await list.getByRole('searchbox').fill(name);
    const choice = list.getByRole('button', { name, exact: true });
    if (keyboard) await choice.press('Enter');
    else await choice.click();
    const heading = card.getByRole('heading', { name, exact: true });
    await heading.waitFor();
    assert.equal(await heading.evaluate(el => el === document.activeElement), true);
    const schoolBox = await heading.boundingBox();
    const mapBox = await map.boundingBox();
    assert.ok(schoolBox.y >= 0 && schoolBox.y + schoolBox.height <= 900, JSON.stringify(schoolBox));
    assert.ok(mapBox.y >= 0 && mapBox.y + mapBox.height / 2 <= 900, JSON.stringify(mapBox));
  }
});

test('selecting a village from school coverage restores focus to that village without opening announcement details', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602');
  const card = page.getByRole('region', { name: '學校卡', exact: true });
  const summary = card.getByText('公告說明', { exact: true });
  await openDisclosure(page, '學區涵蓋 7 村里 · 100 鄰');
  const village = card.getByRole('button', { name: '文化里 · 1–20 鄰', exact: true });
  await village.press('Enter');
  await page.getByRole('region', { name: '選取資訊' }).waitFor();
  assert.equal(await village.evaluate(el => el === document.activeElement), true);
  assert.equal(await summary.evaluate(el => el.parentElement.open), false);
});

test('mobile optional school selection restores focus to the collapsed school chooser', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.setViewportSize({ width: 390, height: 844 });
  const list = page.getByRole('region', { name: '區域學校' });
  await list.getByText('全縣可自由轉入的學校', { exact: true }).press('Enter');
  await list.getByRole('button', { name: '石榴國中（全縣可自由轉入）', exact: true }).press('Enter');
  await page.getByRole('region', { name: '學校卡', exact: true }).getByRole('heading', { name: '石榴國中', exact: true }).waitFor();
  const chooser = page.getByRole('region', { name: '學校卡', exact: true })
    .getByRole('button', { name: '更換學校', exact: true });
  assert.equal(await chooser.evaluate(el => el === document.activeElement), true);
  assert.equal(await chooser.getAttribute('aria-expanded'), 'false');
});

test('regional angles expose one task at a time and keep the selected school as a removable condition', async t => {
  const { page } = await open(t, '#/r/10009010');
  const school = page.getByRole('region', { name: '區域學校', exact: true });
  const card = page.getByRole('region', { name: '學校卡', exact: true });
  const villages = page.getByRole('region', { name: '區域村里', exact: true });
  const audit = page.getByRole('region', { name: '核對清單', exact: true });
  const addresses = page.getByLabel('門牌清單', { exact: true });
  const regionSearch = page.getByLabel('區域內搜尋', { exact: true });
  await school.getByRole('button', { name: '鎮東國小', exact: true }).click();
  await card.waitFor();
  assert.equal(await school.getByRole('searchbox').isVisible(), false);
  assert.equal(await regionSearch.isVisible(), false);
  assert.equal(await page.getByLabel('著色', { exact: true }).isVisible(), false);
  await chooseLens(page, '看村里');
  await villages.waitFor();
  assert.equal(await card.isVisible(), false);
  assert.equal(await addresses.isVisible(), false);
  await chooseLens(page, '核對');
  await audit.waitFor();
  assert.equal(await villages.isVisible(), false);
  await chooseLens(page, '查門牌');
  await regionSearch.fill('文化路205號');
  await regionSearch.press('Enter');
  assert.equal(await audit.isVisible(), false);
  const candidate = page.getByLabel('門牌清單', { exact: true })
    .getByRole('button', { name: '鎮東里 文化路205號', exact: true });
  await candidate.click();
  await page.getByRole('region', { name: '門牌答案', exact: true }).waitFor();
  await chooseLens(page, '找學校');
  await card.getByRole('heading', { name: '鎮東國小', exact: true }).waitFor();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  assert.equal(await answer.isVisible(), false);
  await page.getByRole('button', { name: '查看門牌答案：文化路205號', exact: true }).click();
  await answer.getByRole('group', { name: '門牌登記', exact: true }).getByText('文化路205號', { exact: true }).waitFor();
  await chooseLens(page, '找學校');
  await page.getByRole('button', { name: '移除條件：鎮東國小學區', exact: true }).click();
  await school.getByRole('searchbox', { name: '篩選學校' }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('school'), false);
});
