const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { launchSiteBrowser } = require('./site-browser.cjs');

let browser, server, origin;
before(async () => { ({ browser, server, origin } = await launchSiteBrowser()); });
after(async () => { await browser?.close(); server?.kill(); });

async function open(t, width, route) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  t.after(() => page.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin + '/#/r/' + route);
  const panel = page.getByRole('region', { name: '里鄰明細', exact: true });
  await panel.waitFor();
  return { page, panel, toggle: panel.locator('.ledger-toggle'), search: panel.getByRole('searchbox') };
}

test('village, neighborhood and school searches retain separate full and filtered exports', async t => {
  const { page, panel, toggle, search } = await open(t, 1440, '10009010?school=094602&layers=area');
  assert.match(await toggle.innerText(), /共 100 鄰/);
  assert.equal(await panel.locator('table').count(), 0);
  await toggle.press('Enter');
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  const rows = panel.locator('tbody tr');
  assert.equal(await rows.count(), 100);
  for (const query of ['鎮東國小', '094602']) {
    await search.fill(query);
    assert.equal(await rows.count(), 100);
  }
  await search.evaluate(input => {
    input.value = 'ㄨ';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  assert.equal(await rows.count(), 100);
  await search.fill('文化里 第 １ 鄰');
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator('td').first().textContent(), '斗六市');
  assert.equal(await rows.locator('td').first().getAttribute('title'), '10009010');
  const sources = rows.locator('details');
  assert.equal(await sources.locator(':scope > :not(summary)').count(), 0);
  await sources.locator('summary').click();
  await sources.locator(':scope > div').waitFor();
  assert.match(await panel.getByRole('status').innerText(), /1 \/ 100/);
  for (const [action, count] of [['下載全部里鄰 CSV', 100], ['下載搜尋結果 CSV', 1]]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: action }).click();
    const csv = await fs.readFile(await (await download).path(), 'utf8');
    assert.equal(csv.trimEnd().split('\r\n').length, count + 1);
  }
  await search.fill('查無此里');
  assert.match(await panel.getByRole('status').innerText(), /查無/);
  assert.ok(await panel.getByRole('button', { name: '下載搜尋結果 CSV' }).isDisabled());
  await panel.getByRole('button', { name: '清除搜尋' }).click();
  assert.equal(await rows.count(), 100);
  await search.press('Escape');
  assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
});

test('junior school level, search and disclosure survive presentation changes and browser Back', async t => {
  const { page, panel, toggle, search } = await open(t, 390, '10009010?school=094516&layers=area');
  await toggle.click();
  const level = panel.getByRole('combobox', { name: '一覽表學級' });
  assert.equal(await level.inputValue(), 'junior');
  await search.fill('1鄰');
  await level.focus();
  await level.selectOption('primary');
  await page.waitForURL(/ledger=primary/);
  await page.waitForFunction(() => document.activeElement?.dataset.regionFocus === 'ledger');
  assert.equal(await search.inputValue(), '1鄰');
  assert.equal(await level.inputValue(), 'primary');
  assert.ok(await panel.locator('tbody tr').first().isVisible());
  assert.ok(await panel.locator('.ledger-scroll').evaluate(el => el.clientHeight <= innerHeight * .66));
  await page.getByRole('tab', { name: '看村里', exact: true }).click();
  await page.waitForURL(/lens=area/);
  await page.waitForFunction(() => document.querySelector('.ledger-toggle')?.getAttribute('aria-expanded') === 'false');
  await page.goBack();
  await search.waitFor();
  assert.equal(await search.inputValue(), '1鄰');
  assert.equal(await level.inputValue(), 'primary');
});

test('locating a filtered row moves focus to the map and Back returns to the original row', async t => {
  const { page, panel, toggle, search } = await open(t, 1440, '10009010?layers=area');
  await toggle.click();
  const initialY = (await search.boundingBox()).y;
  await search.fill('文化里第1鄰');
  assert.ok(Math.abs((await search.boundingBox()).y - initialY) < 50);
  const locate = panel.getByRole('button', { name: '文化里第 1 鄰', exact: true });
  await locate.press('Enter');
  const map = page.getByLabel('區域地圖', { exact: true });
  await page.waitForFunction(() => document.activeElement?.matches('.map-stage canvas'));
  const bounds = await map.boundingBox();
  assert.ok(Math.abs(bounds.y) <= 1 && bounds.y + bounds.height < 900);
  assert.match(await page.locator('#map-selected-neighborhood').innerText(), /文化里 1 鄰/);
  await locate.click();
  assert.ok(await map.evaluate(el => el === document.activeElement));
  await page.goBack();
  await page.waitForFunction(() => Boolean(document.activeElement?.dataset.ledgerRow));
  assert.ok(await locate.evaluate(el => el === document.activeElement));
  assert.equal(await search.inputValue(), '文化里第1鄰');
  assert.equal(await panel.locator('tbody tr').count(), 1);
});

test('mobile rows align localities and counts within the screen', async t => {
  const { page, panel, toggle, search } = await open(t, 320, '10009010?layers=area');
  await toggle.click();
  await search.fill('忠孝里第5鄰');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const row = panel.locator('tbody tr').first();
    const locate = row.getByRole('button', { name: /地圖定位\s*忠孝里第 5 鄰/ });
    assert.ok(await locate.isVisible());
    assert.equal(await locate.getAttribute('title'), '忠孝里第 5 鄰');
    const cells = await row.locator('td').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top));
    assert.equal(cells[0], cells[1]);
    assert.equal(cells[1], cells[2]);
    assert.equal(cells[4], cells[5]);
    assert.equal(cells[5], cells[6]);
    assert.equal(cells[7], cells[8]);
    assert.ok((await row.boundingBox()).height < 250);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.ok(await search.evaluate(el => {
      const style = getComputedStyle(el);
      const context = document.createElement('canvas').getContext('2d');
      context.font = style.font;
      return context.measureText(el.placeholder).width < el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    }));
  }
});
