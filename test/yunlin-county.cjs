const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runBuild } = require('../scripts/build-region.cjs');

test('all twenty Yunlin townships build from pinned offline address and village inputs', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yunlin-county-'));
  try {
    for (let town = 1; town <= 20; town++) {
      const code = `10009${String(town).padStart(2, '0')}0`;
      const region = await runBuild({
        inputPath: `data/regions/${code}/input.json.gz`,
        outputPath: path.join(directory, `${code}.json`),
      });
      assert.equal(region.region.code, code);
      assert.equal(region.region.countyCode, '10009');
      assert.ok(region.stats.records > 0, code);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the complete Yunlin announcement builds every township and preserves the frozen Douliu package', async () => {
  const { createHash } = require('node:crypto');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yunlin-rules-'));
  try {
    for (let town = 1; town <= 20; town++) {
      const code = `10009${String(town).padStart(2, '0')}0`;
      const outputPath = path.join(directory, `${code}.json`);
      const reportPath = path.join(directory, `${code}-report.json`);
      const region = await runBuild({ inputPath: `data/regions/${code}/input.json.gz`, outputPath,
        rulesPath: 'data/district-rules/yunlin-115/rules.json', reportPath });
      const report = JSON.parse(fs.readFileSync(reportPath));
      assert.deepEqual(report.rules.untranscribedRows, []);
      assert.ok(Object.keys(region.districts).length > 0);
      if (town === 1) assert.equal(createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex'),
        'd689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939');
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
