const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('one public CLI builds the HTTP site, indexes, all configured regions and unchanged legacy HTML', { timeout: 180000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-site-build-'));
  try {
    const result = spawnSync(process.execPath, ['scripts/build-site.cjs', '--output-dir', dir], { encoding: 'utf8', timeout: 170000 });
    assert.equal(result.status, 0, result.stderr);
    for (const file of ['index.html', 'site/app.js', 'coverage.json', 'schools.json', 'boundaries/counties.json', 'boundaries/regions.json', 'regions/10009010.json', 'announcements/yunlin-115-20260119.json'])
      assert.ok(fs.existsSync(path.join(dir, file)), file);
    const legacy = fs.readFileSync(path.join(dir, 'Douliu-TGOS-Map.html'));
    const baseline = require('./fixtures/douliu-region-package.json').legacyHtml;
    assert.equal(legacy.length, baseline.bytes);
    assert.equal(require('node:crypto').createHash('sha256').update(legacy).digest('hex'), baseline.sha256);
    const coverage = JSON.parse(fs.readFileSync(path.join(dir, 'coverage.json')));
    const inputs = fs.readdirSync('data/regions').filter(code => fs.existsSync(`data/regions/${code}/input.json.gz`));
    assert.deepEqual(coverage.regions.filter(r => r.package).map(r => r.code).sort(), inputs.sort());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
