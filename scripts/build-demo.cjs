const fs = require('node:fs');
const path = require('node:path');
const { prepare, writeJson, writeSnapshot } = require('../test/site-indexes/fixtures.cjs');
const administration = require('../test/fixtures/administration-extra.json');
const { runBuild: buildIndexes } = require('./build-site-indexes.cjs');
const { writeSiteShell } = require('./site-shell.cjs');

const root = path.resolve(__dirname, '..');
const buildDirectory = path.join(root, '.build');
const output = path.join(buildDirectory, 'demo');
const notice = '合成資料示範，請勿用於實際入學或學區查詢。';

async function main() {
  fs.mkdirSync(buildDirectory, { recursive: true });
  const work = fs.mkdtempSync(path.join(buildDirectory, 'demo-'));
  try {
    const stage = path.join(work, 'site');
    const fixture = await prepare(path.join(work, 'inputs'), undefined, {
      syntheticOnly: true,
    });
    const administrationPath = writeSnapshot(path.join(work, 'administration'), {
      ...administration,
      sources: {},
    });
    await buildIndexes({
      regions: fixture.regions,
      rulesPaths: [fixture.rulesPath],
      outputDir: stage,
      allowSynthetic: true,
      schoolDirectoryPath: fixture.schoolDirectoryPath,
      schoolDirectorySha256: fixture.schoolDirectorySha256,
      administrationPath,
      countyNotesPath: writeJson(path.join(work, 'county-notes.json'), {}),
      campusReviews: [],
      campusBaseline: [],
      reviewedAddresses: [],
    });
    fs.mkdirSync(path.join(stage, 'regions'));
    for (const { packagePath } of fixture.regions)
      fs.copyFileSync(packagePath, path.join(stage, 'regions', path.basename(packagePath)));
    writeSiteShell(root, stage, { offline: true });
    const index = path.join(stage, 'index.html');
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8')
      .replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-offline-map>')
      .replace('<meta charset="utf-8">', `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'">`)
      .replace(/<title>.*?<\/title>/, '<title>學區里 SchoolLi｜合成資料示範</title>')
      .replace('<main id="app">', `<p class="demo-notice" style="padding: 0.5rem 1rem; background: #fff3cd; color: #423200">${notice}</p>\n<main id="app">`));
    fs.writeFileSync(path.join(stage, 'notices.txt'), `${notice}\n本網站的行政區、學校、門牌及公告均為本專案測試用合成資料。\n`);
    fs.rmSync(output, { recursive: true, force: true });
    fs.renameSync(stage, output);
    console.log(path.relative(root, output));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
