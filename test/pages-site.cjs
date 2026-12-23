const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { launchSiteBrowser } = require('./site-browser.cjs');

const build = (...args) => spawnSync(process.execPath, ['scripts/build-pages.cjs', ...args], { encoding: 'utf8' });

test('the Pages build answers a doorplate search from compressed data under a project path', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'schoolli-pages-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, 'schoolli');
  const result = build('--input-dir', '.build/demo', '--output-dir', output);
  assert.equal(result.status, 0, result.stderr);
  const files = fs.readdirSync(output, { recursive: true }).map(String);
  assert.deepEqual(files.filter(file => file.endsWith('.json')), []);
  assert.ok(files.includes('coverage.json.gz'));

  const { server, browser, origin } = await launchSiteBrowser({ dir: root });
  t.after(async () => { await browser.close(); server.kill(); });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('response', response => { if (!response.ok()) problems.push(`${response.status()} ${response.url()}`); });
  await page.goto(origin + '/schoolli/index.html');
  const search = page.getByRole('searchbox');
  await search.fill('合成縣甲太平路');
  await search.press('Enter');
  await page.locator('main a[href*="lens=address"]').first().click();
  await page.getByLabel('門牌清單', { exact: true })
    .getByRole('button', { name: '村里A 太平路2號', exact: true }).click();
  const answer = page.getByRole('region', { name: '門牌答案', exact: true });
  await answer.getByText('太平路2號', { exact: true }).waitFor();
  assert.match(await answer.innerText(), /合成甲國小/);
  assert.deepEqual(problems, []);

  // 有些主機會替 .gz 加上 Content-Encoding，瀏覽器交給程式時已經解開。
  const decoded = await browser.newPage();
  await decoded.route('**/*.json.gz', route => {
    const file = path.join(root, new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: 'application/json', body: require('node:zlib').gunzipSync(fs.readFileSync(file)) });
  });
  await decoded.goto(origin + '/schoolli/index.html');
  await decoded.getByRole('table', { name: '各縣市收錄狀態' }).waitFor({ timeout: 5000 });

  const outdated = await browser.newPage();
  await outdated.addInitScript(() => { delete window.DecompressionStream; });
  await outdated.goto(origin + '/schoolli/index.html');
  await outdated.getByRole('alert').filter({ hasText: '請更新瀏覽器' }).waitFor({ timeout: 5000 });
});

test('the Pages build refuses to replace an existing custom output directory', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'schoolli-pages-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'keep.txt'), 'keep');
  const result = build('--input-dir', '.build/demo', '--output-dir', root);
  assert.equal(result.status, 1);
  assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'keep');
});
