const { test } = require('node:test');
const assert = require('node:assert/strict');
const needsData = require('./needs-data.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { regionCatalog } = require('../scripts/region-builder/catalog.cjs');
const { sha256 } = require('../scripts/region-builder/input.cjs');
const { writeSiteNotices } = require('../scripts/site-notices.cjs');

test('site notices preserve source links and both lists of 22 counties', () => {
  const root = path.resolve(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-site-notices-'));
  try {
    writeSiteNotices(root, dir);
    const notices = fs.readFileSync(path.join(dir, 'notices.txt'), 'utf8');
    assert.match(notices, /學區里 SchoolLi 資料來源、授權與隱私/);
    for (const file of ['DATA-SOURCES.md', 'DATA-LICENSE.md', 'THIRD-PARTY-NOTICES.md', 'PRIVACY.md', 'LICENSE']) {
      assert.ok(notices.includes(fs.readFileSync(path.join(root, file), 'utf8').trimEnd()), file);
    }
    const counties = '臺北市 新北市 桃園市 臺中市 臺南市 高雄市 基隆市 新竹縣 苗栗縣 彰化縣 南投縣 雲林縣 嘉義縣 屏東縣 臺東縣 花蓮縣 澎湖縣 金門縣 新竹市 嘉義市 宜蘭縣 連江縣'.split(' ');
    for (const file of ['docs/data-sources/addresses.md', 'docs/data-sources/district-announcements.md']) {
      const source = fs.readFileSync(path.join(root, file), 'utf8').trimEnd();
      assert.ok(notices.includes(source), file);
      // The separate review table repeats counties whose rules are still withheld.
      const inventory = source.split(/\r?\n\r?\n/).find(block => block.startsWith('| 縣市'));
      assert.ok(inventory, file);
      const rows = [...inventory.matchAll(/^\| ([^\s|]{2,3}[縣市])(?:（[^）]+）)? \|/gm)].map(match => match[1]);
      assert.deepEqual(rows.sort(), counties.slice().sort(), file);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('regional snapshots match the release coverage, manifests and announcements', needsData, () => {
  const dataDir = path.resolve(__dirname, '../data');
  const { regions, rulesPaths } = regionCatalog(dataDir);
  const snapshotCodes = regions.map(region => region.code);
  const announcedCodes = rulesPaths.flatMap(rulesPath =>
    JSON.parse(fs.readFileSync(rulesPath)).announcement.regions,
  );
  assert.deepEqual(snapshotCodes.slice().sort(), announcedCodes.sort(), 'each announced region must ship its snapshot');
  assert.equal(regions.length, 352);
  assert.equal(new Set(snapshotCodes.map(code => code.slice(0, 5))).size, 20);

  for (const { code, inputPath } of regions) {
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(inputPath), 'input-manifest.json')));
    const bytes = fs.readFileSync(inputPath);
    assert.equal(bytes.length, manifest.bytes, `${code}: snapshot size`);
    assert.equal(sha256(bytes), manifest.sha256, `${code}: snapshot SHA-256`);
  }
});

// A nationwide build of 352 regions takes about 25 minutes on the reference machine.
test('one public CLI builds the HTTP site, indexes, all configured regions and unchanged legacy HTML', { ...needsData, timeout: 3600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-site-build-'));
  try {
    const result = spawnSync(process.execPath, ['scripts/build-site.cjs', '--output-dir', dir], { encoding: 'utf8', timeout: 3540000, maxBuffer: 64 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    for (const file of ['index.html', 'notices.txt', 'site/app.js', 'coverage.json', 'schools.json', 'boundaries/counties.json', 'boundaries/regions.json', 'regions/10009010.json', 'announcements/yunlin-115-20260119.json'])
      assert.ok(fs.existsSync(path.join(dir, file)), file);
    const fontCss = fs.readFileSync(path.join(dir, 'site/fonts.css'), 'utf8');
    assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /href="site\/fonts.css"/);
    assert.doesNotMatch(fontCss, /https?:|local\(|\.woff\)/);
    assert.deepEqual([...new Set([...fontCss.matchAll(/font-weight:\s*(\d+)/g)].map(match => match[1]))].sort(), ['400', '700']);
    const faces = [...fontCss.matchAll(/@font-face\s*\{([^}]+)\}/g)];
    const fontFiles = faces.map(([, face]) => {
      assert.match(face, /unicode-range:\s*U\+/i);
      assert.match(face, /font-display:\s*swap/);
      const file = face.match(/url\(\.\/fonts\/([^()]+\.woff2)\)/)[1];
      const bytes = fs.readFileSync(path.join(dir, 'site/fonts', file));
      assert.equal(bytes.subarray(0, 4).toString(), 'wOF2');
      assert.deepEqual(bytes, fs.readFileSync(path.join('node_modules/@fontsource/noto-sans-tc/files', file)));
      return file;
    });
    assert.ok(fontFiles.length > 2, 'both weights retain Unicode slicing');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'site/fonts')).sort(), [...fontFiles, 'LICENSE'].sort());
    assert.deepEqual(fs.readFileSync(path.join(dir, 'site/fonts/LICENSE')), fs.readFileSync('node_modules/@fontsource/noto-sans-tc/LICENSE'));
    const legacy = fs.readFileSync(path.join(dir, 'Douliu-TGOS-Map.html'));
    const baseline = require('./fixtures/douliu-region-package.json').legacyHtml;
    assert.equal(legacy.length, baseline.bytes);
    assert.equal(require('node:crypto').createHash('sha256').update(legacy).digest('hex'), baseline.sha256);
    const coverage = JSON.parse(fs.readFileSync(path.join(dir, 'coverage.json')));
    const inputs = fs.readdirSync('data/regions').filter(code => fs.existsSync(`data/regions/${code}/input.json.gz`));
    const collected = coverage.regions.filter(region => region.package);
    assert.deepEqual(collected.map(region => region.code).sort(), inputs.sort());
    assert.equal(collected.reduce((total, region) => total + region.statistics.records, 0), 10_572_591,
      'total effective source doorplate records');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
