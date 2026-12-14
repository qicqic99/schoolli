const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { validateFields } = require('../scripts/region-builder/validate.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.HSINCHU_COUNTY_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [102132, 41511, 14441, 10311, 38332, 25759, 8538, 4874, 2920, 7197, 2355, 2829, 1563];

test('新竹縣 13 區保留 JSON 11 欄和逐層來源序號，別名僅用於對應', () => {
  const seen = new Set();
  const aliases = [];
  let mappings = 0;
  for (const [i, count] of counts.entries()) {
    const code = String(10004010 + i * 10);
    const dir = path.join(root, 'regions', code);
    const input = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(input.config, config);
    validateFields(input);
    assert.equal(config.region.code, code);
    assert.equal(config.addressRegionCode, code.slice(0, 7));
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(config.sourceExclusions, undefined);
    assert.equal(input.addresses.length, count);
    assert.equal(sources.addresses.sha256, '06842e70289f93abeedebadc4487191946443892b07084adc4e976abf70bb376');
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources))
      assert.deepEqual(input.sources[key], source);
    for (const r of input.addresses) {
      const { sourceRow, ...fields } = r;
      assert.equal(Object.keys(fields).length, 11);
      assert.ok(Object.values(fields).every(x => typeof x === 'string'));
      assert.ok(sourceRow > 0 && sourceRow <= 262762);
      seen.add(sourceRow);
    }
    for (const a of config.aliases) aliases.push([a.from, a.to, a.expectedCount]);
    for (const m of config.schoolAddressMappings || []) {
      const row = input.addresses.find(r => r.sourceRow === m.sourceRows[0]);
      assert.equal(addressText(row), m.address);
      mappings++;
    }
    if (i === 0) {
      const [a,b] = input.addresses;
      assert.deepEqual([a.number,b.number], ['１３９號二樓','１３９號三樓']);
      assert.deepEqual([a.x,a.y], [b.x,b.y]);
    }
  }
  assert.equal(seen.size, 262762);
  assert.equal(mappings, 15);
  assert.deepEqual(aliases, [['上\ue397里','上舘里',63],['水？村','水磜村',1]]);
});
