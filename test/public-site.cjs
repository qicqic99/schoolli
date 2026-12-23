const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchSiteBrowser } = require('./site-browser.cjs');

test('downloaded Keelung rules resolve a doorplate and identify areas without published rules', async t => {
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
  const taipei = page.getByRole('row').filter({
    has: page.getByRole('button', { name: '臺北市', exact: true }),
  });
  await taipei.getByText('學區規則尚未開放查詢', { exact: true }).waitFor();
  const yilan = page.getByRole('row').filter({
    has: page.getByRole('button', { name: '宜蘭縣', exact: true }),
  });
  await yilan.getByText('尚無可公開的門牌資料', { exact: true }).waitFor();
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
