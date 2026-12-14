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

test('Taipei coverage opens all twelve districts and lists the announced schools', async t => {
  const page = await open(t, '#/?county=63000');
  const towns = page.getByRole('region', { name: '臺北市鄉鎮市區' });
  const districts = ['松山區', '信義區', '大安區', '中山區', '中正區', '大同區', '萬華區', '文山區', '南港區', '內湖區', '士林區', '北投區'];
  for (const [index, name] of districts.entries()) {
    const link = towns.getByRole('link', { name, exact: true });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '#/r/63000' + String((index + 1) * 10).padStart(3, '0'));
  }
  await page.getByRole('tab', { name: /^學校/ }).click();
  // 212 announced Taipei schools plus four New Taipei schools the announcement names in shared districts.
  await page.getByRole('tab', { name: '學校 216', exact: true }).waitFor();
  const schoolList = page.getByRole('region', { name: '縣市學校' });
  assert.equal(await schoolList.getByText(/^國小 · /).count(), 143);
  assert.equal(await schoolList.getByText(/^國中 · /).count(), 73);
});

test('Futai 19 marks primary coverage as absent from the announcement and keeps the junior answer', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '63000020', '富台里', '松信路173號七樓');
  assert.match(await card.innerText(), /門牌登記：富台里第 19 鄰/);
  const primary = level(page, card, '國小');
  assert.match(await primary.innerText(), /公告未載明/);
  assert.equal(await primary.getByRole('button').count(), 0);
  assert.equal(await card.getByRole('button', { name: '興雅國中', exact: true }).count(), 1);
});

test('Xinfu 1 keeps the announcement and open-data answers pending when they disagree', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '63000090', '新富里', '南港路一段75號');
  const primary = level(page, card, '國小');
  const text = await primary.innerText();
  assert.match(text, /待核對/);
  assert.match(text, /學區資料不一致，請向教育局核對/);
  assert.match(text, /白雲國小、南港國小共同學區/);
  assert.equal(await level(page, card, '國中').getByRole('button', { name: '誠正國中', exact: true }).count(), 1);
});

test('Linjiang 1 keeps the grade transition pending and lists the shared junior district', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '63000030', '臨江里', '通化街121號');
  const primary = await level(page, card, '國小').innerText();
  assert.match(primary, /待核對年級：6年級仍為三興單一學區/);
  assert.match(primary, /三興國小、仁愛國小共同學區/);
  assert.match(await level(page, card, '國中').innerText(), /和平高中附設國中、仁愛國中、大安國中共同學區/);
});

test('Tangbu village resolves the announcement spelling and answers a floor-level doorplate', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '63000070', '糖廍里', '西園路一段220巷36弄2號');
  assert.match(await card.innerText(), /門牌登記：糖廍里第 1 鄰/);
  assert.equal(await card.getByRole('button', { name: '龍山國小', exact: true }).count(), 1);
  assert.equal(await card.getByRole('button', { name: '大理高中附設國中', exact: true }).count(), 1);
  const floor = await addressAnswer(page, '63000030', '龍淵里', '和平東路二段118巷39號七樓');
  assert.match(await floor.innerText(), /門牌登記：龍淵里第 1 鄰/);
  assert.equal(await floor.getByRole('button', { name: '國立臺北教大實小', exact: true }).count(), 1);
  assert.match(await level(page, floor, '國中').innerText(), /和平高中附設國中、金華國中、民族實驗國中、龍門國中共同學區/);
});

test('官方鄰界有版本、合併鄰及無門牌圖形，手機可查登記差異', async t => {
  const page = await open(t, '#/r/63000030?lens=area&v=63000030029&focus=63000030029:10,11,12,13&layers=area');
  const legend = page.getByLabel('資料等級圖例');
  assert.match(await legend.innerText(), /臺北市民政局官方鄰界.*2026-09-21/);
  for (const date of ['2026-11-26','2026-12-02']) assert.ok((await legend.innerText()).includes(date));
  assert.match(await page.getByLabel('選取資訊').innerText(), /住安里 10–13 鄰/);
  await page.goto(origin + '/#/r/63000030?lens=audit&audit=128&layers=area');
  await page.getByRole('button', { name: /^定位無門牌/ }).first().click();
  await page.getByLabel('選取資訊').getByText(/無門牌/).first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/#/r/63000020?lens=audit&audit=16&layers=area,marks');
  await page.getByRole('button', { name: /落點與登記鄰不同：254 個位置 · 967 筆/ }).waitFor();
  await page.getByLabel('門牌清單', { exact: true }).getByRole('button').first().click();
  await page.getByRole('region', { name: '門牌答案', exact: true }).getByText(/官方圖落點/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('十二區官方圖與核對總數固定，無推估 cell，學區仍依登記', () => {
  const totals = { units: 0, combined: 0, noOfficial: 0, noAddresses: 0, mismatchPositions: 0, mismatchRecords: 0 };
  for (let code = 63000010; code <= 63000120; code += 10) {
    const data = JSON.parse(require('node:fs').readFileSync(`dist/regions/${code}.json`));
    assert.equal(data.neighborhoodSource, 'official');
    assert.equal(data.sources.neighborhoods.date, '2026-09-21');
    assert.ok(!data.cellEncoding);
    for (const key in totals) totals[key] += data.stats.official[key];
    for (const p of Object.values(data.positions))
      for (const [site, r] of Object.entries(p.registrations)) {
        assert.ok(!r.cell && !r.edges);
        const [, v, n] = site.split('~');
        assert.ok(data.districts[v + '/' + n]);
        if (r.flags & 16) assert.ok(r.officialAtPoint.length);
      }
  }
  assert.deepEqual(totals, { units: 9607, combined: 19, noOfficial: 2, noAddresses: 25,
    mismatchPositions: 2136, mismatchRecords: 8222 });
});

test('內湖缺圖鄰的明細及 CSV 保留門牌，信義重疊可定位', async t => {
  const page = await open(t, '#/r/63000100?lens=audit&audit=64&v=63000100014&n=22&layers=area,dots');
  const panel = page.getByRole('region', { name: '里鄰明細', exact: true });
  await panel.locator('.ledger-toggle').click();
  assert.equal(await panel.locator('tbody tr td').nth(8).innerText(), '無');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: '下載全部里鄰 CSV' }).click();
  const csv = await require('node:fs/promises').readFile(await (await download).path(), 'utf8');
  assert.match(csv, /門牌位置數.*官方鄰界/);
  assert.doesNotMatch(csv, /推估色塊/);
  await page.goto(origin + '/#/r/63000020?lens=audit&audit=256&layers=area');
  const audit = page.getByRole('region', { name: '核對清單' });
  await audit.getByRole('button', { name: /官方鄰界重疊 · 11 處/ }).waitFor();
  await audit.getByRole('button', { name: /鄰 · .*m²/ }).first().click();
  await page.getByLabel('選取資訊').waitFor();
});

test('黎忠里崇德街 269 號依登記保留共同學區，不套用地理落點的單一學校', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '63000020', '黎忠里', '崇德街269號');
  assert.match(await card.innerText(), /黎忠里第 19 鄰/);
  assert.match(await card.innerText(), /官方圖落點 · 黎順里 5 鄰/);
  const primary = level(page, card, '國小');
  for (const name of ['三興國小', '大安國小'])
    assert.equal(await primary.getByRole('button', { name, exact: true }).count(), 1);
});
