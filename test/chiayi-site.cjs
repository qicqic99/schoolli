const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { launchSiteBrowser } = require('./site-browser.cjs');

let server, browser, origin;
before(async () => { ({ server, browser, origin } = await launchSiteBrowser()); });
after(async () => { await browser?.close(); server?.kill(); });

async function open(t, hash = '#/') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.goto(origin + '/' + hash);
  return page;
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

async function search(page, query) {
  const input = page.getByRole('searchbox', { name: '搜尋', exact: true });
  await input.fill(query);
  await input.press('Enter');
  const results = page.getByRole('region', { name: '搜尋結果' });
  await results.waitFor();
  return results;
}

async function addressAnswer(page, code, village, address) {
  await page.goto(origin + `/#/r/${code}?lens=address&q=${encodeURIComponent(village + address)}`);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: village + ' ' + address, exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  return card;
}

test('Chiayi coverage opens both districts and lists exactly 20 primary and 8 junior schools', async t => {
  const page = await open(t, '#/?county=10020');
  const towns = page.getByRole('region', { name: '嘉義市鄉鎮市區' });
  for (const [name, code] of [['東區', '10020010'], ['西區', '10020020']]) {
    const link = towns.getByRole('link', { name, exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#/r/' + code);
  }
  await page.getByRole('tab', { name: /^學校/ }).click();
  await page.getByRole('tab', { name: '學校 28', exact: true }).waitFor();
  const schoolList = page.getByRole('region', { name: '縣市學校' });
  assert.equal(await schoolList.getByText(/^國小 · /).count(), 20);
  assert.equal(await schoolList.getByText(/^國中 · /).count(), 8);
  await schoolList.getByRole('button', { name: '民生國中', exact: true }).click();
  const card = page.getByRole('region', { name: '學校卡' });
  await card.getByRole('heading', { name: '民生國中', exact: true }).waitFor();
  assert.match(await card.innerText(), /校園範圍定位/);
  assert.doesNotMatch(await card.innerText(), /校址未對應/);
  assert.match(page.url(), /\/10020020\?/);
});

test('Chiayi searches both spellings of 磚磘里 while displaying the official name', async t => {
  const page = await open(t);
  for (const query of ['嘉義市西區磚磘里', '嘉義市西區磚[磘]里']) {
    const results = await search(page, query);
    const village = results.getByRole('link', { name: '嘉義市西區磚[磘]里', exact: true });
    await village.waitFor();
    assert.match(await village.getAttribute('href'), /10020020\?lens=area&v=10020020018/);
  }
  const results = await search(page, '嘉義市西區磚磘里玉山路100號');
  await results.getByRole('link', { name: /磚\[磘\]里玉山路100號/ }).click();
  const card = page.getByRole('region', { name: '門牌答案' });
  await card.waitFor();
  assert.match(await card.innerText(), /磚\[磘\]里第 5 鄰/);
});

test('West District address retains boys and girls branches and locates an East District neighborhood', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10020020', '文化里', '忠義街80號');
  const text = await card.innerText();
  assert.match(text, /門牌登記：文化里第 10 鄰/);
  assert.match(text, /男生：蘭潭國中/);
  assert.match(text, /女生：嘉義國中/);
  await card.getByRole('button', { name: '蘭潭國中', exact: true }).click();
  const school = page.getByRole('region', { name: '學校卡' });
  await school.getByRole('heading', { name: '蘭潭國中', exact: true }).waitFor();
  const crossDistrict = (await openLedger(page))
    .getByRole('row').filter({ has: page.getByRole('cell', { name: '東區', exact: true }).and(page.locator('[title="10020010"]')) })
    .getByRole('button', { name: /第 \d+ 鄰/ }).first();
  await crossDistrict.click();
  await page.waitForURL(url => /^10020010\d{3}:\d+$/.test(new URLSearchParams(url.hash.split('?')[1]).get('focus')));
  assert.match(page.url(), /r\/10020020/);
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  assert.equal(params.get('school'), '203507');
  assert.match(params.get('focus'), /^10020010\d{3}:\d+$/);
  await page.getByRole('region', { name: '選取資訊', exact: true }).waitFor();
});

test('Dingliao 5 distinguishes lane 365 from other addresses and preserves the lane in the ledger and CSV', async t => {
  const page = await open(t);
  const shared = await addressAnswer(page, '10020010', '頂寮里', '吳鳳南路365巷165號');
  const primary = shared.locator('.answer-district-row').filter({ has: page.getByRole('heading', { name: '國小', exact: true }) });
  assert.match(await shared.innerText(), /門牌登記：頂寮里第 5 鄰/);
  assert.match(await primary.innerText(), /宣信國小、興安國小共同學區/);
  assert.match(await primary.innerText(), /自由學區/);
  assert.equal(await shared.getByText(/另有 \d+ 所學校可自由轉入/).count(), 0);
  const single = await addressAnswer(page, '10020010', '頂寮里', '信興街74號');
  assert.match(await single.innerText(), /門牌登記：頂寮里第 5 鄰/);
  assert.equal(await single.getByRole('button', { name: '興安國小', exact: true }).count(), 0);
  assert.equal(await single.getByRole('button', { name: '宣信國小', exact: true }).count(), 1);
  await page.goto(origin + '/#/r/10020010?v=10020010051&n=5');
  const list = page.getByRole('region', { name: '區域學校' });
  await list.waitFor();
  assert.equal(await list.getByText(/可自由轉入的學校/).count(), 0);
  const row = (await openLedger(page)).getByRole('row')
    .filter({ has: page.getByRole('button', { name: '頂寮里第 5 鄰', exact: true }) });
  await row.getByText('公告原文與條件', { exact: true }).click();
  await row.getByText(/吳鳳南路 365巷：宣信國小、興安國小共同學區/).first().waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載全部里鄰 CSV', exact: true }).click();
  const csv = await fs.readFile(await (await downloadPromise).path(), 'utf8');
  assert.match(csv, /頂寮里,5,.*吳鳳南路 365巷：宣信國小、興安國小共同學區/);
});

test('Beixin 13 keeps a real doorplate and marks primary coverage as absent from the announcement', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10020020', '北新里', '北社尾路282號附1');
  assert.match(await card.innerText(), /門牌登記：北新里第 13 鄰/);
  const primary = card.locator('.answer-district-row').filter({ has: page.getByRole('heading', { name: '國小', exact: true }) });
  assert.match(await primary.innerText(), /公告未載明/);
  assert.equal(await primary.getByRole('button').count(), 0);
  assert.equal(await card.getByRole('button', { name: '北園國中', exact: true }).count(), 1);
});

test('Chaoyang 1 keeps both pending street-side branches under each student condition', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10020010', '朝陽里', '民國路78號');
  const junior = card.locator('.answer-district-row').filter({ has: page.getByRole('heading', { name: '國中', exact: true }) });
  const text = await junior.innerText();
  const [, branches] = text.split('\n男生：');
  const [boys, girls] = branches.split('\n女生：');
  assert.match(boys, /待核對/);
  assert.match(boys, /朝陽街以南：南興國中/);
  assert.match(boys, /朝陽街以北：蘭潭國中/);
  assert.match(girls, /待核對/);
  assert.match(girls, /朝陽街以南：南興國中/);
  assert.match(girls, /朝陽街以北：嘉義國中/);
});

test('address search mentions missing source characters only for a scoped miss', async t => {
  const page = await open(t);
  const notice = '部分市府門牌資料的街路或地名有缺字，可改用里名查詢。';
  for (const prefix of ['嘉義市', '嘉義市東區', '嘉義市西區']) {
    const results = await search(page, prefix + '不存在路9900號');
    await results.getByText('查無已收錄的門牌', { exact: true }).waitFor();
    await results.getByText(notice, { exact: true }).waitFor();
  }
  const unscoped = await search(page, '不存在路9900號');
  await unscoped.getByText('查無已收錄的門牌', { exact: true }).waitFor();
  assert.equal(await unscoped.getByText(notice, { exact: true }).count(), 0);
  const found = await search(page, '嘉義市西區磚磘里');
  await found.getByRole('link', { name: '嘉義市西區磚[磘]里', exact: true }).waitFor();
  assert.equal(await found.getByText(notice, { exact: true }).count(), 0);
});
