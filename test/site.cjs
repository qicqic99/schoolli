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
  assert.match(await card.innerText(), /\n完整：/);
  await page.getByRole('button', { name: '移除條件：鎮東國小學區', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
});

test('village and audit filters keep Douliu counts, conditional answers and other choices visible', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.getByLabel('村里', { exact: true }).selectOption({ label: '文化里' });
  await page.getByText(/1,269 筆門牌/).waitFor();
  const options = await page.getByLabel('村里', { exact: true }).locator('option').evaluateAll(nodes => nodes.map(n => n.value).filter(Boolean));
  assert.equal(options.length, 40);
  for (const code of options) {
    await page.getByLabel('村里', { exact: true }).selectOption(code);
    assert.ok(await page.getByLabel('門牌清單', { exact: true }).getByRole('button').count());
  }
  await page.goto(origin + '/#/r/10009010?audit=2');
  await page.getByText(/筆門牌 · 52 個位置$/).waitFor();
  await page.getByLabel('核對篩選').selectOption('1');
  await page.getByText(/筆門牌 · 987 個位置$/).waitFor();
  await page.goto(origin + '/#/r/10009010');
  await page.getByLabel('村里', { exact: true }).selectOption({ label: '社口里' });
  await page.getByLabel('鄰', { exact: true }).selectOption('12');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  const card = page.getByRole('region', { name: '門牌答案' });
  assert.match(await card.innerText(), /永昌東街以北/);
  assert.match(await card.innerText(), /永昌東街以南/);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-09-01/s);
  const optional = card.locator('details');
  assert.match(await optional.locator('summary').innerText(), /另有 \d+ 所學校可自由轉入/);
  assert.equal(await optional.getAttribute('open'), null);
  await optional.locator('summary').click();
  assert.match(await optional.innerText(), /實驗教育/);
  await page.getByLabel('村里', { exact: true }).selectOption({ label: '三光里' });
  await page.getByLabel('鄰', { exact: true }).selectOption('6');
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  assert.match(await card.innerText(), /重光國小/);
});

async function syntheticAssets(t, mutate = () => {}, transform = value => value) {
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'region-browser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = await require('./site-indexes/fixtures.cjs').prepare(dir, mutate);
  const outputDir = path.join(dir, 'site');
  await require('../scripts/build-site-indexes.cjs').runBuild({
    regions: f.regions, rulesPaths: [f.rulesPath], outputDir,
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
test('cross-region school ledger and card use index counts without downloading another region', async t => {
  const intercept = await syntheticAssets(t);
  const { page, requests } = await open(t, '#/r/99000010?school=990001', intercept);
  const ledger = page.getByRole('table', { name: '學區里鄰一覽表' });
  await ledger.waitFor();
  const row = ledger.getByRole('row').filter({ hasText: '村里B' });
  assert.match(await row.innerText(), /4.*2.*1/s);
  const card = page.getByRole('region', { name: '學校卡' });
  assert.match(await card.innerText(), /屬於 6 筆.*待核對 1 筆/s);
  assert.match(await card.innerText(), /村里B/);
  assert.equal(requests.filter(url => url.includes('/regions/99000020.json')).length, 0);
  await row.getByRole('link', { name: '到該區地圖' }).click();
  await page.getByText('3 筆門牌 · 2 個位置', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: /太平路2號/ }).count(), 0);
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
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案' });
  assert.match(await card.innerText(), /來源 b-two/);
  assert.doesNotMatch(await card.innerText(), /來源 b-one|來源 b-three/);
  assert.match(await card.innerText(), /男生.*女生/s);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路4號', exact: true }).click();
  assert.match(await card.innerText(), /公告未載明/);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: '村里A 太平路3號', exact: true }).click();
  assert.match(await card.innerText(), /待核對.*太平路路側.*來源 b-three/s);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 CSV', exact: true }).click()]);
  const bytes = fs.readFileSync(await download.path());
  assert.deepEqual([...bytes.subarray(0, 3)], [239, 187, 191]);
  const csv = bytes.subarray(3).toString();
  assert.match(csv, /區域代碼.*公告版本.*國小條件.*國小公告原文.*國小來源參照.*國中條件.*國中公告原文.*國中來源參照/);
  assert.match(csv, /99000010/);
  assert.match(csv, /男生.*女生/);
  assert.match(csv, /來源 b-three/);
  assert.match(csv, /synthetic-115.*P1/);
  assert.equal(csv.trim().split('\r\n').length, 2);
  await page.goto(origin + '/#/r/99000010?school=990001');
  await page.getByText('3 筆門牌 · 2 個位置', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: /太平路2號/ }).count(), 0);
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
  await page.getByLabel('門牌點', { exact: true }).uncheck();
  await page.getByLabel('核對標記', { exact: true }).uncheck();
  await map.click({ position: { x: box.width / 2, y: box.height / 2 } });
  assert.equal(await page.getByRole('region', { name: '門牌答案' }).count(), 0);
  await page.goto(origin + '/#/r/10009010?focus=10009010031:1,2');
  await page.getByRole('region', { name: '選取資訊' }).waitFor();
  assert.match(await page.getByRole('region', { name: '選取資訊' }).innerText(), /推估鄰別.*1、2 鄰.*國小.*國中/s);
  await page.getByRole('region', { name: '選取資訊' }).getByRole('button', { name: /查看.*學區/ }).first().click();
  assert.ok(new URL(page.url()).hash.includes('school='));
});

test('audit lists address-pending records and school cards preserve notes, branch and site states', async t => {
  const intercept = await syntheticAssets(t, f => {
    conditionalRegion(f);
    f.rules.entries[0].branchName = '甲分校';
    f.rules.entries[0].notes.push({ tags: ['總量管制'], sourceText: '合成招生總量限制', page: 1 });
  });
  const { page } = await open(t, '#/r/99000010?lens=audit', async (route, url) => {
    if (url.pathname === '/schools.json') {
      const registry = { formatVersion: 1, schools: [{ code: '990001', countyCode: '99000', level: 'primary', regionCode: '99000010', regionName: '甲', name: '合成甲國小', shortName: '合成甲國小', address: '名錄校址原文', branchNames: ['甲分校'], site: null, siteStatus: { status: 'unmatched', label: '校址未對應', reason: '名錄地址無門牌符合' }, completeness: { label: '完整', reasons: [] } }] };
      await route.fulfill({ json: registry }); return true;
    }
    return intercept(route, url);
  });
  const audit = page.getByRole('region', { name: '核對清單' });
  await audit.waitFor();
  assert.match(await audit.innerText(), /依門牌判定落入待核對：國小 2 筆/);
  await page.getByRole('region', { name: '區域學校' }).getByRole('button', { name: '合成甲國小', exact: true }).click();
  const card = page.getByRole('region', { name: '學校卡' });
  assert.match(await card.innerText(), /校址未對應.*名錄地址無門牌符合/s);
  assert.match(await card.innerText(), /甲分校/);
  assert.match(await card.innerText(), /總量管制.*合成招生總量限制/s);
  assert.match(await card.innerText(), /115 學年度.*2026-01-19.*2026-12-11/s);
});

test('regional school search narrows choices and removable shared filters recover the full scope', async t => {
  const { page } = await open(t, '#/r/10009010');
  await page.getByLabel('搜尋學校').fill('石榴');
  const list = page.getByRole('region', { name: '區域學校' });
  assert.equal(await list.getByRole('button').count(), 2);
  await page.getByLabel('搜尋學校').fill('石榴國小');
  await page.getByLabel('搜尋學校').press('Enter');
  await page.getByRole('region', { name: '學校卡' }).waitFor();
  await page.getByLabel('村里', { exact: true }).selectOption({ label: '文化里' });
  await page.getByRole('button', { name: '移除條件：石榴國小學區', exact: true }).click();
  await page.getByText(/1,269 筆門牌/).waitFor();
  await page.getByRole('button', { name: '移除條件：文化里', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
  await page.getByLabel('著色', { exact: true }).selectOption('nei');
  await page.getByText('鄰別著色：同鄰同色', { exact: true }).waitFor();
});

test('ledger reveals school notes and all source branches; school map action clears narrower filters', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&v=10009010039');
  const ledger = page.getByRole('table', { name: '學區里鄰一覽表' });
  await ledger.waitFor();
  await ledger.locator('details').first().locator('summary').click();
  assert.match(await ledger.innerText(), /來源|公告原文/);
  await page.getByRole('button', { name: '查看學區地圖範圍', exact: true }).click();
  await page.getByText('7,088 筆門牌 · 5,246 個位置', { exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('v'), false);
});

test('optional choices deduplicate school levels without losing announcement text or repeating primary schools', async t => {
  const intercept = await syntheticAssets(t, f => {
    for (const [i, entry] of f.rules.entries.slice(0, 2).entries()) for (let j = 0; j < 2; j++) entry.statements.push({ id: `optional-${i}-${j}`, scope: { kind: 'county', countyCode: '99000' }, role: 'optional', schools: [entry.schoolCode], sourceText: `自由轉入原文${i}-${j}`, page: 1, label: `合成${i ? '乙' : '甲'}國小` });
  });
  const { page } = await open(t, '#/r/99000010?site=300100_2700100~99000010001~1&addr=太平路1號', intercept);
  const choices = page.getByRole('region', { name: '門牌答案' }).locator('details');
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
  assert.match(await card.innerText(), /門牌登記：村里A第 1 鄰/);
  assert.match(await card.innerText(), /門牌登記：村里A第 2 鄰/);
  assert.match(await card.innerText(), /不完整.*有對不到村里的範圍/s);
  assert.match(await card.innerText(), /對不到村里的範圍：石仔坑公告原文/);
  await page.getByRole('tab', { name: '核對', exact: true }).click();
  assert.match(await page.getByRole('region', { name: '核對清單' }).innerText(), /石仔坑公告原文/);
});

test('all nineteen Douliu school filters retain the frozen legacy page source-record and position totals', async t => {
  const { page: legacy } = await open(t);
  await legacy.goto(origin + '/Douliu-TGOS-Map.html');
  await legacy.locator('#schoolList button').first().waitFor();
  const { page } = await open(t);
  for (const school of require('../data/schools.json').schools) {
    const cancel = legacy.getByRole('button', { name: '取消選擇', exact: true });
    if (await cancel.count()) await cancel.click();
    await legacy.locator('#schoolList').getByRole('button', { name: new RegExp(school.name) }).click();
    const expected = await legacy.locator('#total').innerText();
    await page.goto(origin + '/#/r/10009010?school=' + school.code);
    await page.getByText(expected, { exact: true }).waitFor();
  }
});

test('all twenty collected Yunlin regions render their source counts and map without runtime errors', async t => {
  const { page } = await open(t);
  const regions = JSON.parse(fs.readFileSync('dist/coverage.json')).regions.filter(r => r.package);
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
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 CSV', exact: true }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /1 至 1 號（單號）/);
});

test('school CSV filenames retain region, academic year, school and village scope', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602&v=10009010039');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下載 CSV', exact: true }).click()]);
  assert.equal(download.suggestedFilename(), '斗六市115學年度學區里鄰_鎮東國小_文化里.csv');
});

test('school cards retain village and neighborhood totals and can focus a whole covered village', async t => {
  const { page } = await open(t, '#/r/10009010?school=094602');
  const card = page.getByRole('region', { name: '學校卡' });
  await card.waitFor();
  assert.match(await card.innerText(), /學區村里數 7.*學區鄰數 100/s);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  await card.getByRole('button', { name: '文化里 · 1–20 鄰', exact: true }).click();
  const selectionParams = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(selectionParams.has('site'), false);
  assert.equal(selectionParams.has('addr'), false);
  const focus = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('focus');
  assert.equal(focus, '10009010039:1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20');
  await page.getByRole('region', { name: '選取資訊' }).waitFor();
});

test('reset region query clears combined conditions and restores default layers and coloring', async t => {
  const { page } = await open(t, '#/r/10009010?lens=address&q=太平路48號&color=nei&layers=area&ledger=junior');
  await page.getByRole('button', { name: '重設區域查詢', exact: true }).click();
  await page.getByText('56,579 筆門牌 · 45,797 個位置', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#/r/10009010');
  assert.equal(await page.getByRole('tab', { name: '學校', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByLabel('門牌點', { exact: true }).isChecked(), true);
  assert.equal(await page.getByLabel('著色', { exact: true }).inputValue(), 'primary');
});

test('national search matches school names and villages with status and no district or region downloads', async t => {
  const { page, requests } = await open(t, '#/search?q=雲林縣斗六市鎮東國小');
  await page.getByRole('button', { name: '開啟鎮東國小', exact: true }).waitFor();
  assert.match(await page.locator('main').innerText(), /校址已對應/);
  assert.match(await page.locator('main').innerText(), /完整/);
  assert.equal(requests.filter(url => /\/school-districts\/|\/regions\//.test(url)).length, 0);
  await page.goto(origin + '/#/search?q=斗六市文化里');
  await page.getByRole('link', { name: '雲林縣斗六市文化里', exact: true }).waitFor();
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 0);
});

test('national search explains uncollected regions and villages, and school cards stay searchable', async t => {
  const { page, requests } = await open(t, '#/search?q=宜蘭縣宜蘭市中山路1號');
  await page.getByText('尚未收錄', { exact: true }).first().waitFor();
  assert.match(await page.locator('main').innerText(), /門牌資料未公開/);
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
  await page.getByText('選定學校：鎮東國小', { exact: true }).waitFor();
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
  assert.equal(requests.filter(url => /\/regions\//.test(url)).length, 1);
  assert.ok(requests.some(url => url.endsWith('/regions/99000020.json')));
  const fallback = await syntheticAssets(t, () => {}, (payload, path) => {
    if (path === '/coverage.json') for (const r of payload.regions) if (r.code === '99000020') { delete r.package; r.status = 'uncollected'; }
    if (path === '/schools.json') for (const s of payload.schools) if (s.regionCode === '99000020') { s.site = null; s.siteStatus = { status: 'uncollected', label: '校址尚未收錄' }; }
    return payload;
  });
  const second = await open(t, '#/search?q=合成國中', fallback);
  await second.page.getByRole('button', { name: '開啟合成國中', exact: true }).click();
  await second.page.getByRole('heading', { name: '甲', exact: true }).waitFor();
  assert.equal(second.requests.filter(url => /\/regions\//.test(url)).length, 1);
  assert.ok(second.requests.some(url => url.endsWith('/regions/99000010.json')));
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
  await page.getByRole('heading', { name: '全國總覽', exact: true }).waitFor();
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
  await page.goto(origin + '/#/search?q=台南市');
  await page.getByText('尚未收錄', { exact: true }).first().waitFor();
  assert.equal(await page.getByRole('link', { name: '臺南市總覽', exact: true }).getAttribute('href'), '#/?county=67000');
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
      data.excludedAddresses.push({ ...data.excludedAddresses[0], regionCode: '10009010', address: '保竹70號' });
      await route.fulfill({ json: data }); return true;
    }
  });
  await second.page.getByText('來源鄰別為 0，未收錄', { exact: true }).waitFor();
  await second.page.getByRole('link', { name: /雲林縣斗六市.*保竹70號/ }).waitFor();
});
