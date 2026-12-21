const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
async function launchSiteBrowser({ dir = 'dist' } = {}) {
  let server, browser, origin;
  server = spawn(process.execPath, ['scripts/preview-site.cjs', '--port', '0', '--dir', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  origin = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
    server.on('exit', code => reject(new Error(`preview exited ${code}`)));
    server.stderr.on('data', chunk => reject(new Error(String(chunk))));
  });
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  return { server, browser, origin };
}
module.exports = { launchSiteBrowser };
