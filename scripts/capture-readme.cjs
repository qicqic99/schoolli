// 重拍 README 的畫面。先以 npm run build:public 建置含雲林縣的公開網站。
// 只放行本機資產，畫面不含線上底圖；門牌案例使用雲林縣政府的公開地址。
const fs = require('node:fs');
const { launchSiteBrowser } = require('../test/site-browser.cjs');

const DOULIU = '#/r/10009010';
const desktop = { width: 1360, height: 850 };
const shots = [
  { name: 'overview', hash: '#/', viewport: desktop,
    ready: page => page.getByRole('table', { name: '各縣市收錄狀態' }).waitFor() },
  { name: 'address', hash: `${DOULIU}?lens=address&q=${encodeURIComponent('雲林路二段515號')}`, viewport: desktop,
    ready: async page => {
      await page.getByRole('button', { name: '鎮西里 雲林路二段515號', exact: true }).click();
      await page.getByRole('region', { name: '門牌答案', exact: true }).waitFor();
    } },
  { name: 'school', hash: `${DOULIU}?school=094601`, viewport: desktop,
    ready: page => page.getByRole('region', { name: '學校卡', exact: true }).waitFor() },
  { name: 'village', hash: `${DOULIU}?lens=area&v=10009010039`, viewport: desktop,
    ready: page => page.getByRole('button', { name: '21 鄰', exact: true }).waitFor() },
  { name: 'mobile', hash: `${DOULIU}?school=094601`, viewport: { width: 390, height: 844 },
    ready: page => page.getByRole('heading', { name: '斗六市', exact: true }).waitFor() },
];

(async () => {
  const { server, browser, origin } = await launchSiteBrowser({ dir: '.build/public-site' });
  try {
    fs.mkdirSync('docs/images', { recursive: true });
    for (const { name, hash, viewport, ready } of shots) {
      const page = await browser.newPage({ viewport, locale: 'zh-TW' });
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(`${origin}/${hash}`);
      await ready(page);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(1500); // 地圖停止縮放後才完整重繪
      const file = `docs/images/${name}.png`;
      await page.screenshot({ path: file });
      console.log(`${file} ${fs.statSync(file).size}`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
