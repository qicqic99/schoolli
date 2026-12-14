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

// One doorplate per county collected on 2026-12-14, chosen where both levels have a single announced school.
const counties = [
  ['65000', '新北市', 29, '65000010', '溪北里', '1', '溪北路2號', '沙崙國小', '溪崑國中'],
  ['68000', '桃園市', 13, '68000010', '龍山里', '24', '龍山街230號', '龍山國小', '內壢國中'],
  ['66000', '臺中市', 29, '66000010', '中華里', '23', '中華西街76號', '太平國小', '向上國中'],
  ['67000', '臺南市', 37, '67000010', '嘉芳里', '6', '新中路15號', '新民國小', '南新國中'],
  ['64000', '高雄市', 38, '64000010', '新豐里', '7', '建國四路3號', '鹽埕國小', '鹽埕國中'],
  ['10004', '新竹縣', 13, '10004010', '新港里', '10', '西濱路一段3號', '新港國小', '鳳岡國中'],
  ['10007', '彰化縣', 26, '10007010', '磚[磘]里', '10', '環河街370號', '忠孝國小', '彰安國中'],
  ['10008', '南投縣', 13, '10008010', '鳳山里', '15', '八卦路1653號', '西嶺國小', '鳳鳴國中'],
  ['10010', '嘉義縣', 18, '10010010', '安仁里', '8', '學府路一段30號', '安東國小', '太保國中'],
  ['10013', '屏東縣', 33, '10013010', '前進里', '24', '建國路668號', '前進國小', '公正國中'],
  ['10015', '花蓮縣', 13, '10015010', '國福里', '12', '石壁街28號', '國福國小', '自強國中'],
  ['10014', '臺東縣', 16, '10014010', '建興里', '2', '建興路273號', '建和國小', '知本國中'],
];

for (const [code, name, regions, region, village, neighborhood, address, primary, junior] of counties) {
  test(`${name} lists ${regions} collected districts and answers a doorplate at both levels`, async t => {
    const page = await open(t, '#/?county=' + code);
    const towns = page.getByRole('region', { name: name + '鄉鎮市區' });
    await towns.getByRole('link').first().waitFor();
    assert.equal(await towns.getByRole('link').count(), regions);
    const card = await addressAnswer(page, region, village, address);
    assert.ok((await card.innerText()).includes(`門牌登記：${village}第 ${neighborhood} 鄰`));
    assert.equal(await level(page, card, '國小').getByRole('button', { name: primary, exact: true }).count(), 1);
    assert.equal(await level(page, card, '國中').getByRole('button', { name: junior, exact: true }).count(), 1);
  });
}

test('Changhua shows that its tables carry no academic year instead of inventing one', async t => {
  const page = await open(t, '#/r/10007010');
  await page.getByText(/現行公告（未標示學年度） · 學區公告 2026-05-08/).first().waitFor();
});

test('a Banqiao address outside the Guangfu district gets a definite primary school', async t => {
  const page = await open(t);
  const card = await addressAnswer(page, '65000010', '留侯里', '福德街39號');
  const primary = level(page, card, '國小');
  assert.equal(await primary.getByRole('button', { name: '板橋國小', exact: true }).count(), 1);
  assert.doesNotMatch(await primary.innerText(), /待核對/);
});
