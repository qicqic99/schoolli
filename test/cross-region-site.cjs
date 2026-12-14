const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launchSiteBrowser } = require('./site-browser.cjs');

const lunbei = '10009120';
const tuku = '10009050';
const lunbeiJunior = '094511';
const fixture = path => JSON.parse(fs.readFileSync('dist/' + path));
const route = (entry, school = lunbeiJunior, query = '') =>
  `#/r/${entry}?school=${school}${query && '&' + query}`;
const regionPath = code => '/regions/' + code + '.json';
const args = page => new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
const map = page => page.getByLabel('區域地圖', { exact: true });
const card = page => page.getByRole('region', { name: '學校卡', exact: true });
const ledger = page => page.getByRole('region', { name: '里鄰明細', exact: true });
const scope = page => page.getByRole('group', { name: '學區顯示範圍', exact: true });
const scopeButton = (page, label) => scope(page).getByRole('button', { name: new RegExp('^(?:✓ )?' + label.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '$') });

let browser, server, origin;
before(async () => { ({ browser, server, origin } = await launchSiteBrowser()); });
after(async () => { await browser?.close(); server?.kill(); });

async function open(t, hash, { viewport = { width: 1440, height: 1000 }, intercept } = {}) {
  const page = await browser.newPage({ viewport, timezoneId: 'Asia/Taipei' });
  page.setDefaultTimeout(15000);
  t.after(() => page.close());
  const requests = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', async request => {
    const url = new URL(request.request().url());
    if (url.origin !== origin) return request.abort();
    requests.push(url.pathname);
    if (intercept && await intercept(request, url)) return;
    await request.continue();
  });
  await page.goto(origin + '/' + hash);
  return { page, requests };
}

async function checkCounts(page, neighbors, records) {
  const toggle = ledger(page).locator('.ledger-toggle');
  await toggle.filter({ hasText: `共 ${neighbors} 鄰` }).waitFor();
  await card(page).getByText(new RegExp('門牌屬於 ' + records.toLocaleString('zh-TW') + ' 筆')).waitFor();
  await page.getByText(new RegExp('^' + records.toLocaleString('zh-TW') + ' 筆門牌 ·')).waitFor();
}

async function ledgerRows(page) {
  const toggle = ledger(page).locator('.ledger-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  return ledger(page).locator('tbody tr');
}

async function districtFillPixels(page) {
  return map(page).evaluate(canvas => {
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let amber = 0, magenta = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] !== 140) continue;
      if (rgba[i] === 240 && rgba[i + 1] === 179 && rgba[i + 2] === 35) amber++;
      // Maguang Junior's color is the other stripe in Tuku's free-choice area.
      if (rgba[i] === 158 && rgba[i + 1] === 87 && rgba[i + 2] === 148) magenta++;
    }
    return { amber, magenta };
  });
}

async function download(page, button) {
  const event = page.waitForEvent('download');
  await button.click();
  const file = await event;
  return fs.readFileSync(await file.path(), 'utf8');
}

function checkCsv(csv, expected) {
  assert.match(csv, /^\uFEFF區域代碼,公告版本/);
  const countByRegion = new Map();
  for (const line of csv.trimEnd().split('\r\n').slice(1)) {
    const region = line.split(',')[0];
    countByRegion.set(region, (countByRegion.get(region) || 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(countByRegion), expected);
}

test('Lunbei Junior has identical default area and CSV from either town, and scope changes keep map, records, list and export in sync', async t => {
  let firstCsv, firstMap;
  for (const entry of [lunbei, tuku]) {
    const { page, requests } = await open(t, route(entry, lunbeiJunior, 'layers=area,pins'));
    await checkCounts(page, 252, 10152);
    assert.equal(args(page).get('scope'), null);
    assert.equal(await scopeButton(page, '全部學區').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(requests.filter(path => path.startsWith('/regions/')).sort(), [regionPath(tuku), regionPath(lunbei)]);
    await page.evaluate(() => document.fonts.ready);
    const pixels = await map(page).evaluate(canvas => canvas.toDataURL());
    const csv = await download(page, card(page).getByRole('button', { name: '下載 CSV', exact: true }));
    checkCsv(csv, { [tuku]: 12, [lunbei]: 240 });
    assert.match(csv, /10009050,.*新庄里,.*自由學區/);
    if (entry === lunbei) {
      firstCsv = csv;
      firstMap = pixels;
      continue;
    }
    assert.equal(csv, firstCsv);
    assert.equal(pixels, firstMap);
    await card(page).getByText('大成路91號', { exact: true }).waitFor();
    const combined = await districtFillPixels(page);
    assert.ok(combined.amber > 1000 && combined.magenta > 100, JSON.stringify(combined));
    assert.match(await page.getByRole('group', { name: '資料等級圖例' }).innerText(), /一般學區為單色，自由學區為斜紋/);

    const coverage = card(page).locator('.school-coverage');
    assert.match(await coverage.innerText(), /崙背鄉[\s\S]*一般|一般[\s\S]*崙背鄉/);
    assert.match(await coverage.innerText(), /土庫鎮[\s\S]*自由學區|自由學區[\s\S]*土庫鎮/);
    const legend = page.getByRole('group', { name: '學區狀態圖例' });
    await page.locator('summary').filter({ hasText: /^圖層與圖例$/ }).click();
    assert.match(await legend.innerText(), /一般[\s\S]*自由學區/);
    const symbols = page.getByRole('group', { name: '地圖符號' });
    assert.match(await symbols.innerText(), /選定學校校址/);

    const rows = await ledgerRows(page);
    assert.equal(await rows.count(), 252);
    await ledger(page).getByRole('searchbox').fill('土庫鎮 新庄里');
    assert.equal(await rows.count(), 12);
    const filtered = await download(page, ledger(page).getByRole('button', { name: '下載搜尋結果 CSV' }));
    checkCsv(filtered, { [tuku]: 12 });

    await scopeButton(page, '崙背鄉（校址）').click();
    await checkCounts(page, 240, 9641);
    assert.equal(args(page).get('scope'), lunbei);
    const ordinary = await districtFillPixels(page);
    assert.ok(ordinary.amber > 1000 && ordinary.magenta === 0, JSON.stringify(ordinary));
    assert.equal(await scopeButton(page, '崙背鄉（校址）').getAttribute('aria-pressed'), 'true');
    checkCsv(await download(page, card(page).getByRole('button', { name: '下載 CSV', exact: true })), { [lunbei]: 240 });

    await scopeButton(page, '土庫鎮').click();
    await checkCounts(page, 12, 511);
    assert.equal(args(page).get('scope'), tuku);
    const freeChoice = await districtFillPixels(page);
    assert.ok(freeChoice.amber > 100 && freeChoice.magenta > 100, JSON.stringify(freeChoice));
    assert.notEqual(await map(page).evaluate(canvas => canvas.toDataURL()), pixels);
    const localRows = await ledgerRows(page);
    await ledger(page).getByRole('searchbox').fill('');
    assert.equal(await localRows.count(), 12);
    assert.ok((await localRows.locator('td:first-child').allTextContents()).every(name => name === '土庫鎮'));
    checkCsv(await download(page, ledger(page).getByRole('button', { name: '下載全部里鄰 CSV' })), { [tuku]: 12 });

    await page.goBack();
    await checkCounts(page, 240, 9641);
    await page.goBack();
    await checkCounts(page, 252, 10152);
    await page.goForward();
    await checkCounts(page, 240, 9641);
    await page.reload();
    await checkCounts(page, 240, 9641);
    await scopeButton(page, '全部學區').click();
    await checkCounts(page, 252, 10152);
    assert.equal(args(page).get('scope'), null);
  }
});

test('regional address search can find a doorplate across town only when it is in the displayed school scope', async t => {
  const { page } = await open(t, route(lunbei, lunbeiJunior, 'lens=address&q=' + encodeURIComponent('西新庄36號')));
  const list = page.getByLabel('門牌清單', { exact: true });
  const address = list.getByRole('button', { name: /新庄里 .*西新庄36號/ });
  await address.waitFor();
  await page.goto(origin + '/' + route(lunbei, lunbeiJunior, 'scope=' + lunbei + '&lens=address&q=' + encodeURIComponent('西新庄36號')));
  await list.getByText('查無已收錄的門牌', { exact: true }).waitFor();
  await page.goto(origin + '/' + route(lunbei, lunbeiJunior, 'scope=' + tuku + '&lens=address&q=' + encodeURIComponent('西新庄36號')));
  await address.click();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  await answer.waitFor();
  assert.match(await answer.innerText(), /新庄里第 10 鄰/);
  assert.match(await answer.innerText(), /自由學區/);
  assert.match(await answer.innerText(), /崙背國中/);
});

test('a cross-town package failure is visible and retry restores all areas', async t => {
  let fail = true;
  const { page, requests } = await open(t, route(lunbei), {
    async intercept(request, url) {
      if (!fail || url.pathname !== regionPath(tuku)) return false;
      await request.fulfill({ status: 503 });
      return true;
    },
  });
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /載入|503/);
  assert.equal(await card(page).count(), 0);
  fail = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await checkCounts(page, 252, 10152);
  assert.equal(requests.filter(path => path === regionPath(tuku)).length, 2);
});

test('mobile scope controls fit and a new school clears the previous school scope', async t => {
  const { page, requests } = await open(t, route(lunbei), { viewport: { width: 390, height: 844 } });
  await checkCounts(page, 252, 10152);
  for (const button of await scope(page).getByRole('button').all()) {
    const box = await button.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.height >= 44, JSON.stringify(box));
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await scopeButton(page, '土庫鎮').click();
  await checkCounts(page, 12, 511);
  const change = card(page).getByRole('button', { name: '更換學校', exact: true });
  if (await change.getAttribute('aria-expanded') === 'false') await change.click();
  const chooser = page.getByRole('region', { name: '區域學校', exact: true });
  const other = chooser.getByRole('button', { name: '崙背國小', exact: true });
  await other.click();
  await card(page).getByRole('heading', { name: '崙背國小', exact: true }).waitFor();
  assert.equal(args(page).get('scope'), null);
  assert.equal(await scope(page).count(), 0);
  assert.deepEqual(requests.filter(path => path.startsWith('/regions/')).sort(), [regionPath(tuku), regionPath(lunbei)]);
});

test('all 557 cross-region schools have the same neighborhood inventory in region packages and county indexes', () => {
  const { schoolScopeRegions } = require('../src/site/school-scope.js');
  const coverage = fixture('coverage.json');
  const schools = fixture('schools.json').schools;
  const regionDistricts = new Map();
  for (const region of coverage.regions.filter(region => region.package)) {
    const { districts } = fixture(region.package.path);
    for (const [unit, levels] of Object.entries(districts)) {
      for (const [level, result] of Object.entries(levels)) {
        for (const code of result.schools) {
          const key = code + '/' + level;
          if (!regionDistricts.has(key)) regionDistricts.set(key, []);
          regionDistricts.get(key).push(region.code + '/' + unit);
        }
      }
    }
  }

  const crossRegion = [...regionDistricts].filter(([, rows]) =>
    new Set(rows.map(row => row.split('/')[0])).size > 1);
  assert.equal(crossRegion.length, 557);
  const indexes = coverage.counties.filter(county => county.status === 'collected')
    .flatMap(county => fixture(`school-districts/${county.code}.json`).schools);
  const threeRegions = [];
  for (const [key, rows] of crossRegion) {
    const [code, level] = key.split('/');
    const school = schools.find(s => s.code === code && s.level === level);
    const indexed = indexes.find(s => s.code === code && s.level === level);
    assert.ok(indexed, key);
    assert.deepEqual(indexed.rows.map(r => `${r.regionCode}/${r.villageCode}/${r.neighborhood}`).sort(), rows.sort(), key);
    const expectedCodes = [...new Set(rows.map(row => row.split('/')[0]))].sort();
    assert.deepEqual(schoolScopeRegions(indexed, school, coverage).map(r => r.code).sort(), expectedCodes, key);
    if (expectedCodes.length === 3) threeRegions.push(code);
  }
  // 68 schools span three regions nationwide; the Yunlin pair is the one browser-tested below.
  for (const code of ['094525', '094530', '183504']) assert.ok(threeRegions.includes(code), code);
});

test('one school with three areas loads each package once and exposes every area', async t => {
  const { page, requests } = await open(t, route(tuku, '094525'));
  await card(page).getByRole('heading', { name: '土庫國中', exact: true }).waitFor();
  const controls = scope(page).getByRole('button');
  assert.deepEqual(await controls.allTextContents(), ['全部學區', '土庫鎮（校址）', '虎尾鎮', '元長鄉']);
  assert.deepEqual(requests.filter(path => path.startsWith('/regions/')).sort(), [
    regionPath('10009030'), regionPath(tuku), regionPath('10009170'),
  ]);
});

test('a single-region school keeps its entry package and invalid scope links can recover', async t => {
  const { page, requests } = await open(t, route('10009010', '094602'));
  await card(page).getByRole('heading', { name: '鎮東國小', exact: true }).waitFor();
  assert.equal(await scope(page).count(), 0);
  assert.deepEqual(requests.filter(path => path.startsWith('/regions/')), [regionPath('10009010')]);

  await page.goto(origin + '/' + route(lunbei, lunbeiJunior, 'scope=10009200'));
  await page.getByRole('status').filter({ hasText: '連結中的項目在目前資料版本找不到' }).waitFor();
  assert.equal(args(page).get('scope'), null);
  assert.ok(!requests.includes(regionPath('10009200')));
});

test('selecting a school from filtered regional results retains the full school district after retry', async t => {
  let fail = true;
  const { page, requests } = await open(t, `#/r/${lunbei}?v=10009120001&q=${encodeURIComponent('東明村')}`, {
    async intercept(request, url) {
      if (!fail || url.pathname !== regionPath(tuku)) return false;
      await request.fulfill({ status: 503 });
      return true;
    },
  });
  assert.equal(args(page).get('v'), '10009120001');
  assert.equal(args(page).get('q'), '東明村');
  await page.getByRole('region', { name: '區域學校', exact: true }).getByRole('button', { name: '崙背國中', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '土庫鎮' }).waitFor();
  assert.equal(await card(page).count(), 0);
  fail = false;
  await page.getByRole('button', { name: '重試', exact: true }).click();
  await checkCounts(page, 252, 10152);
  assert.equal(args(page).get('q'), null);
  assert.equal(args(page).get('v'), null);
  assert.equal(requests.filter(path => path === regionPath(tuku)).length, 2);
});

test('Donghe Junior shows unmapped original text in Gukeng and removes it from the Douliu scope', async t => {
  const douliu = '10009010';
  const { page } = await open(t, route(douliu, '094527'));
  const details = card(page).getByText('公告說明', { exact: true });
  await details.click();
  assert.match(await card(page).innerText(), /圳頭坑、石仔坑/);
  await ledgerRows(page);
  assert.match(await ledger(page).innerText(), /圳頭坑、石仔坑/);

  await scopeButton(page, '斗六市').click();
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('scope') === '10009010');
  await card(page).getByRole('heading', { name: '東和國中', exact: true }).waitFor();
  if (!await details.evaluate(el => el.parentElement.open)) await details.click();
  assert.doesNotMatch(await card(page).innerText(), /圳頭坑|石仔坑/);
  await ledgerRows(page);
  assert.doesNotMatch(await ledger(page).innerText(), /圳頭坑|石仔坑/);

  await scopeButton(page, '古坑鄉（校址）').click();
  await card(page).getByRole('heading', { name: '東和國中', exact: true }).waitFor();
  if (!await details.evaluate(el => el.parentElement.open)) await details.click();
  assert.match(await card(page).innerText(), /圳頭坑、石仔坑/);
});

test('choosing Maguang Junior from the Tuku map legend uses its local school district', async t => {
  const { page } = await open(t, route(lunbei));
  await checkCounts(page, 252, 10152);
  await scopeButton(page, '土庫鎮').click();
  await checkCounts(page, 12, 511);
  await page.locator('summary').filter({ hasText: /^圖層與圖例$/ }).click();
  await page.getByRole('group', { name: '國中學區色票', exact: true }).getByRole('button', { name: '馬光國中', exact: true }).click();
  await card(page).getByRole('heading', { name: '馬光國中', exact: true }).waitFor();
  await checkCounts(page, 133, 6039);
  assert.equal(args(page).get('scope'), null);
  assert.equal(await scope(page).count(), 0);
  assert.match(page.url(), /r\/10009050/);
});
