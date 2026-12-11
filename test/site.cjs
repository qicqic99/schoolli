const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const fs = require('node:fs');
const zlib = require('node:zlib');
let server, browser, origin;
before(async () => {
  server = spawn(process.execPath, ['scripts/preview-site.cjs', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  origin = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
    server.on('exit', code => reject(new Error(`preview exited ${code}`)));
    server.stderr.on('data', chunk => reject(new Error(String(chunk))));
  });
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
});
after(async () => { await browser?.close(); server?.kill(); });
async function open(t, hash = '#/', intercept) {
  const page = await browser.newPage({ timezoneId: 'Asia/Taipei' });
  page.setDefaultTimeout(2500);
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
  await page.goto(origin + '/' + hash);
  return { page, requests };
}
test('HTTP overview loads only overview assets within the 500 KB gzip budget', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  await page.getByRole('link', { name: '斗六市', exact: true }).waitFor();
  const paths = [...new Set(requests.map(url => new URL(url).pathname))];
  assert.ok(paths.includes('/coverage.json'));
  assert.ok(paths.includes('/boundaries/counties.json'));
  assert.ok(paths.includes('/boundaries/regions.json'));
  assert.equal(paths.filter(p => /\/regions\/|\/schools.json|\/villages.json|\/addresses.json/.test(p)).length, 0);
  const bytes = paths.reduce((sum, p) => sum + zlib.gzipSync(fs.readFileSync('dist' + (p === '/' ? '/index.html' : p)), { level: 9 }).length, 0);
  assert.ok(bytes <= 500000, `${bytes} gzip bytes`);
  assert.equal(new URL(page.url()).hash, '#/');
});
test('direct region URL shows its name and source versions; search URL restores the query', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /115 學年度.*2026-01-19/s);
  assert.match(await page.locator('main').innerText(), /門牌資料.*2026-09-01/);
  assert.equal(await page.getByRole('tab', { name: '學校', exact: true }).getAttribute('aria-selected'), 'true');
  await page.goto(origin + '/#/search?q=文化');
  await page.getByRole('heading', { name: '全國搜尋', exact: true }).waitFor();
  assert.equal(await page.getByRole('searchbox').inputValue(), '文化');
});
test('search assets load on first focus only, and selecting a school loads only its county index', async t => {
  const { page, requests } = await open(t);
  await page.getByRole('link', { name: '斗六市', exact: true }).waitFor();
  await page.getByRole('searchbox').focus();
  await page.getByText('搜尋已就緒', { exact: true }).waitFor();
  for (const file of ['schools.json', 'villages.json', 'addresses.json']) assert.equal(requests.filter(url => url.endsWith('/' + file)).length, 1);
  assert.equal(requests.filter(url => url.includes('/school-districts/')).length, 0);
  await page.getByRole('link', { name: '斗六市', exact: true }).click();
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  await page.getByLabel('搜尋學校').fill('鎮東國小');
  await page.getByRole('button', { name: '選定學校', exact: true }).click();
  await page.getByText('學校資料已載入', { exact: true }).waitFor();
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
  await page.getByRole('link', { name: '斗六市', exact: true }).waitFor();
  await page.context().setOffline(true);
  await page.getByRole('link', { name: '斗六市', exact: true }).click();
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
  assert.equal(await page.getByRole('tab', { name: '學校', exact: true }).getAttribute('aria-selected'), 'true');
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
  await page.getByRole('tab', { name: '里鄰', exact: true }).click();
  await page.waitForURL(/lens=area/);
  assert.equal(await page.evaluate(() => history.length), count + 1);
  await page.getByLabel('著色').selectOption('junior');
  await page.waitForURL(/color=junior/);
  await page.getByLabel('一覽表學級').selectOption('junior');
  await page.waitForURL(/ledger=junior/);
  await page.getByLabel('核對篩選').selectOption('2');
  await page.waitForURL(/audit=2/);
  await page.getByLabel('門牌點').uncheck();
  await page.waitForURL(/layers=/);
  assert.equal(await page.evaluate(() => history.length), count + 1);
  await page.goBack();
  await page.getByRole('tab', { name: '學校', exact: true, selected: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  await page.goForward();
  await page.getByRole('tab', { name: '里鄰', exact: true, selected: true }).waitFor();
  assert.equal(await page.getByLabel('著色').inputValue(), 'junior');
  assert.equal(await page.getByLabel('門牌點').isChecked(), false);
  await page.getByLabel('村里').selectOption({ label: '文化里' });
  await page.waitForURL(/v=10009010/);
  await page.getByLabel('鄰', { exact: true }).selectOption('1');
  await page.waitForURL(/n=1/);
  assert.equal(await page.evaluate(() => history.length), count + 3);
  await page.getByRole('link', { name: '全國總覽', exact: true }).click();
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
  const overviewCount = await page.evaluate(() => history.length);
  await page.getByLabel('收錄狀態').selectOption('collected');
  await page.waitForURL(/status=collected/);
  await page.getByLabel('排序').selectOption('name');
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
test('submitting a delayed school search cannot overwrite a newer query angle', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { page } = await open(t, '#/r/10009010', async (route, url) => {
    if (url.pathname === '/schools.json') { await gate; await route.continue(); return true; }
  });
  await page.getByRole('heading', { name: '斗六市', exact: true }).waitFor();
  await page.getByLabel('搜尋學校').fill('鎮東國小');
  await page.getByRole('button', { name: '選定學校', exact: true }).click();
  await page.getByRole('tab', { name: '里鄰', exact: true }).click();
  await page.getByRole('tab', { name: '里鄰', exact: true, selected: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).hash, '#/r/10009010?lens=area');
  assert.equal(await page.getByRole('heading', { level: 2 }).innerText(), '斗六市');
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
