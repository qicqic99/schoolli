const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.HUALIEN_DATA_ROOT || path.resolve(__dirname, '../data');
const records = [52823, 5570, 10846, 9506, 36838, 10099, 5516, 2005, 5620, 4370, 4416, 1866, 1883];
const villages = [44, 12, 15, 9, 19, 15, 14, 5, 11, 13, 9, 6, 6];
const units = [1036, 227, 320, 237, 582, 267, 223, 75, 173, 255, 125, 56, 106];

test('花蓮 Big5 原始列連續，保留樓層、缺字、座標文字及校址證據', () => {
  let row = 2, missing = 0, mappings = 0;
  for (const [i, count] of records.entries()) {
    const code = String(10015010 + i * 10);
    const dir = path.join(root, 'regions', code);
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    assert.deepEqual(raw.config, config);
    assert.equal(sources.addresses.sha256, '903919e7d27973c697a292721b779e0665426128b61797580ae69a8004b81f13');
    assert.equal(raw.sources.addresses.sha256, sources.addresses.sha256);
    assert.equal(raw.config.coordinateReferenceSystem, 'EPSG:3826');
    const input = applySourceExceptions(raw);
    assert.equal(input.villages.length, villages[i]);
    assert.equal(input.addresses.length, count);
    const registrations = new Set();
    const start = row;
    for (const a of input.addresses) {
      assert.equal(a.sourceRow, row++);
      assert.equal(a.regionCode, code.slice(0, -1));
      assert.equal(a.countyCode, '10015');
      assert.ok(Object.values(a).filter(v => typeof v === 'string').length === 11);
      registrations.add(a.village + '/' + Number(a.neighborhood));
      if (a.street.includes('?') || a.locality.includes('?')) missing++;
    }
    assert.equal(registrations.size, units[i]);
    for (const mapping of config.schoolAddressMappings || []) {
      mappings++;
      assert.equal(addressText(input.addresses[mapping.sourceRows[0] - start]), mapping.address);
    }
    if (code === '10015050') {
      const floors = input.addresses.filter(a => addressText(a).startsWith('南埔新村1號'));
      assert.equal(floors.length, 5);
      assert.equal(addressText(floors[4]), '南埔新村1號五樓');
    }
  }
  assert.equal(row - 2, 151358);
  assert.equal(missing, 1645);
  assert.equal(mappings, 23);
});
