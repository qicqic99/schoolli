const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { validateFields } = require('../scripts/region-builder/validate.cjs');

const data = process.env.PINGTUNG_DATA_ROOT || path.resolve(__dirname, '../data');

test('屏東 33 區保留每筆原欄、CP950 缺字與排除紀錄', () => {
  const sourceRows = new Set();
  let kept = 0, missing = 0, squares = 0, aliases = 0, empty = 0, omitted = 0;
  const mappings = [];
  for (let i = 1; i <= 33; i++) {
    const code = '10013' + String(i).padStart(2, '0') + '0';
    const dir = path.join(data, 'regions', code);
    const input = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(config, input.config);
    assert.equal(config.region.code, code);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(input.sources.addresses.sha256, '73583aa44e67aeccacdf2c6ffb0b4efee1954d2247ffe5bc7a2a2019f7d7914f');
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources))
      assert.deepEqual(input.sources[key], source);
    const collected = applySourceExceptions(input);
    validateFields(collected);
    kept += collected.addresses.length;
    aliases += config.aliases.reduce((a, x) => a + x.expectedCount, 0);
    omitted += config.omittedVillages?.length || 0;
    mappings.push(...(config.schoolAddressMappings || []));
    for (const row of input.addresses) {
      assert.equal(row.regionCode + '0', code);
      assert.equal(Object.keys(row).length, 12);
      assert.ok(row.sourceRow >= 2 && row.sourceRow <= 335206);
      sourceRows.add(row.sourceRow);
      const raw = Object.values(row).join('');
      if (raw.includes('?')) missing++;
      if (raw.includes('■')) squares++;
      if (!row.neighborhood) empty++;
      assert.ok(!raw.includes('�'));
    }
    if (code === '10013280') {
      assert.equal(input.addresses.filter(r => r.village === '三和村').length, 885);
      assert.equal(collected.sourceExclusions.excludedRecords, 885);
      assert.equal(collected.addresses.length, 1210);
    }
  }
  assert.deepEqual([sourceRows.size, kept, missing, squares, aliases, empty, omitted, mappings.length],
    [335205, 334311, 6392, 66, 4015, 9, 5, 4]);
});
