const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchSiteBrowser } = require('./site-browser.cjs');

test('demo searches synthetic addresses and shows the schools for a selected doorplate', async t => {
  const { server, browser, origin } = await launchSiteBrowser({ dir: '.build/demo' });
  t.after(async () => { await browser.close(); server.kill(); });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const externalRequests = [];
  await page.route('**/*', route => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    externalRequests.push(url);
    return route.abort();
  });
  await page.goto(origin);
  await page.getByText('合成資料示範，請勿用於實際入學或學區查詢。', { exact: true }).waitFor();
  assert.equal(await page.getByRole('note').count(), 1);
  const search = page.getByRole('searchbox');
  await search.fill('合成縣甲太平路');
  await search.press('Enter');
  await page.getByRole('heading', { name: '全國搜尋' }).waitFor();
  await page.locator('main a[href*="lens=address"]').first().click();
  await page.getByRole('heading', { name: '甲', exact: true }).waitFor();
  await page.getByLabel('門牌清單', { exact: true })
    .getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  await answer.getByText('太平路2號', { exact: true }).waitFor();
  assert.match(await answer.innerText(), /合成甲國小/);
  assert.match(await answer.innerText(), /合成國中/);
  await page.getByText('離線圖層', { exact: true }).waitFor();
  await page.goto(origin + '/#/r/99000010?layers=area,use');
  await page.getByText('離線圖層', { exact: true }).waitFor();
  assert.equal(await page.locator('iframe[title="TGOS 街道底圖"]').count(), 0);
  for (const file of ['tgos-frame.html', 'tgos-frame.js'])
    assert.equal((await page.request.get(origin + '/site/' + file)).status(), 404);
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
});
