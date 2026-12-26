const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchSiteBrowser } = require('./site-browser.cjs');

test('downloaded Keelung rules resolve a doorplate and explain uncollected counties', async t => {
  const { server, browser, origin } = await launchSiteBrowser({ dir: '.build/public-site' });
  t.after(async () => { await browser.close(); server.kill(); });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('note').filter({ hasText: '查詢結果供參考，入學資格以主管機關與學校公告為準。' }).waitFor();
  await page.getByRole('row').filter({ has: page.getByRole('button', { name: '基隆市', exact: true }) })
    .getByText('已收錄', { exact: true }).waitFor();
  const yilan = page.getByRole('row').filter({
    has: page.getByRole('button', { name: '宜蘭縣', exact: true }),
  });
  await yilan.getByText(/門牌位置須付費申請，未經許可不得公開/).waitFor();
  const lienchiang = page.getByRole('row').filter({
    has: page.getByRole('button', { name: '連江縣', exact: true }),
  });
  await lienchiang.getByText(/沒有公開的門牌位置資料/).waitFor();
  const search = page.getByRole('searchbox');
  await search.fill('基隆市中正區中正路391號');
  await search.press('Enter');
  await page.getByRole('heading', { name: '全國搜尋' }).waitFor();
  await page.locator('main a[href*="lens=address"]').filter({ hasText: '391號' }).first().click();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  await answer.getByText('中正路391號', { exact: true }).waitFor();
  const text = await answer.innerText();
  assert.match(text, /國小公告原文/);
  assert.match(text, /國中公告原文/);
  assert.match(text, /實際入學與總量管制以主管機關與學校公告為準/);
  await page.getByRole('note').filter({ hasText: '入學資格以主管機關與學校公告為準' }).waitFor();
  assert.deepEqual(errors, []);
});

test('a school whose directory address matches no doorplate is placed inside its official campus', async t => {
  const { server, browser, origin } = await launchSiteBrowser({ dir: '.build/public-site' });
  t.after(async () => { await browser.close(); server.kill(); });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + '/#/r/10017060?lens=school&school=173512');
  const card = page.getByRole('region', { name: '學校卡' });
  await card.getByRole('heading', { name: '建德國中', exact: true }).waitFor();
  assert.match(await card.innerText(), /校園範圍定位/);
  assert.doesNotMatch(await card.innerText(), /校址未對應/);
  await page.getByText('圖層與圖例', { exact: true }).click();
  await page.getByRole('group', { name: '地圖符號', exact: true })
    .getByText('選定學校校址 · 本校 · 校園範圍定位', { exact: true }).waitFor();
});

test('public build rejects restore paths inside its output, including symlink aliases', t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const output = path.resolve('.build/public-site');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'schoolli-overlap-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const alias = path.join(temp, 'restored-data');
  fs.symlinkSync(output, alias, 'dir');
  for (const input of [output, path.join(output, 'restore'), alias, path.join(alias, 'site')]) {
    const result = spawnSync(process.execPath, ['scripts/build-public-site.cjs', '--input-dir', input], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /還原輸入與公開網站輸出目錄不得重疊/);
  }
});
