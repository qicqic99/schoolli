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
