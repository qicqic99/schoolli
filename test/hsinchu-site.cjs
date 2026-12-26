const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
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

async function addressAnswer(page, code, village, address) {
  await page.goto(origin + `/#/r/${code}?lens=address&q=${encodeURIComponent(village + address)}`);
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button', { name: village + ' ' + address, exact: true }).click();
  const card = page.getByRole('region', { name: '門牌答案', exact: true });
  await card.waitFor();
  return card;
}

const level = (page, card, name) =>
  card.locator('.answer-district-row').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('Hsinchu coverage opens three districts and lists 31 primary and 15 junior schools', async t => {
  const page = await open(t, '#/?county=10018');
  const towns = page.getByRole('region', { name: '新竹市鄉鎮市區' });
  for (const [name, code] of [['東區', '10018010'], ['北區', '10018020'], ['香山區', '10018030']]) {
    const link = towns.getByRole('link', { name, exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#/r/' + code);
  }
  await page.getByRole('tab', { name: /^學校/ }).click();
  await page.getByRole('tab', { name: '學校 46', exact: true }).waitFor();
  const schoolList = page.getByRole('region', { name: '縣市學校' });
  assert.equal(await schoolList.getByText(/^國小 · /).count(), 31);
  assert.equal(await schoolList.getByText(/^國中 · /).count(), 15);
  await schoolList.getByRole('button', { name: '南華國中', exact: true }).click();
  const card = page.getByRole('region', { name: '學校卡' });
  await card.getByRole('heading', { name: '南華國中', exact: true }).waitFor();
  assert.match(await card.innerText(), /校園範圍定位/);
  assert.doesNotMatch(await card.innerText(), /校址未對應/);
});

test('Xingnan 7 keeps both schools pending on the NTHU affiliated school admission result', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10018020', '興南里', '西門街125號三樓');
  assert.match(await card.innerText(), /門牌登記：興南里第 7 鄰/);
  const primary = level(page, card, '國小');
  const text = await primary.innerText();
  assert.match(text, /待核對/);
  assert.match(text, /清大附小/);
  assert.match(text, /西門國小/);
  assert.equal(await level(page, card, '國中').getByRole('button', { name: '育賢國中', exact: true }).count(), 1);
});

test('Keya 8 marks junior coverage as absent from the announcement and keeps the primary answer', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10018020', '客雅里', '凌雲街80號');
  assert.match(await card.innerText(), /門牌登記：客雅里第 8 鄰/);
  const junior = level(page, card, '國中');
  assert.match(await junior.innerText(), /公告未載明/);
  assert.equal(await junior.getByRole('button').count(), 0);
  assert.equal(await card.getByRole('button', { name: '西門國小', exact: true }).count(), 1);
});

test('Keya 3 lists all three junior schools of the shared district', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10018020', '客雅里', '延平路一段261巷75號');
  assert.match(await card.innerText(), /門牌登記：客雅里第 3 鄰/);
  assert.match(await level(page, card, '國中').innerText(), /成德高中國中部、竹光國中、虎林國中共同學區/);
});

test('Xiangshan addresses registered under the truncated village name resolve to 香村里', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '10018030', '香村里', '國中街2巷35號');
  assert.match(await card.innerText(), /門牌登記：香村里第 12 鄰/);
  assert.equal(await level(page, card, '國小').getByRole('button').count() > 0, true);
});
