const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

// A nationwide build of 352 regions takes about 25 minutes on the reference machine.
test('one public CLI builds the HTTP site, indexes, all configured regions and unchanged legacy HTML', { timeout: 3600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-site-build-'));
  try {
    const result = spawnSync(process.execPath, ['scripts/build-site.cjs', '--output-dir', dir], { encoding: 'utf8', timeout: 3540000, maxBuffer: 64 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    for (const file of ['index.html', 'site/app.js', 'coverage.json', 'schools.json', 'boundaries/counties.json', 'boundaries/regions.json', 'regions/10009010.json', 'announcements/yunlin-115-20260119.json'])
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
    assert.deepEqual(coverage.regions.filter(r => r.package).map(r => r.code).sort(), inputs.sort());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
