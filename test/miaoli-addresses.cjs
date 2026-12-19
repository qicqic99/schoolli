const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.MIAOLI_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [39944, 18868, 10919, 41666, 48821, 15558, 4965, 4705, 12350,
  6389, 3901, 3373, 5926, 1899, 6769, 2310, 1675, 1429];

test('苗栗 CP950 原始 11 欄、樓層、缺字與校址對照均保留', () => {
  let aliases = 0, missing = 0, squares = 0, villages = 0, mappings = 0;
  const all = new Set();
  for (const [index, count] of counts.entries()) {
    const code = String(10005010 + index * 10);
    const dir = path.join(root, 'regions', code);
    const { config, sources, addresses, villages: list } = loadInput(path.join(dir, 'input.json.gz'));
    const { sources: original, ...expected } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(config, expected);
    assert.equal(sources.addresses.sha256, original.addresses.sha256);
    assert.equal(sources.addresses.sha256, '150e007465d6448811515f6c0da421bb7fa4a0903d67a930271e7a8470b91e09');
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(addresses.length, count);
    villages += list.length;
    const byRow = new Map();
    for (const a of addresses) {
      assert.equal(a.regionCode, code.slice(0, -1));
      assert.equal(a.countyCode, '10005');
      assert.equal(Object.values(a).filter(v => typeof v === 'string').length, 11);
      if (Object.values(a).join('').includes('?')) missing++;
      if (Object.values(a).join('').includes('■')) squares++;
      assert.ok(a.sourceRow >= 2 && a.sourceRow <= 231468 && !all.has(a.sourceRow));
      all.add(a.sourceRow);
      byRow.set(a.sourceRow, a);
    }
    if (!index) {
      assert.equal(addressText(byRow.get(3)), '中山路1號二樓');
      assert.equal(byRow.get(3).x, '232155.242');
    }
    for (const alias of config.aliases) {
      assert.ok(list.some(v => v.name === alias.to));
      assert.equal(addresses.filter(a => a.village === alias.from).length, alias.expectedCount);
      aliases += alias.expectedCount;
    }
    for (const mapping of config.schoolAddressMappings || []) {
      mappings++;
      const a = byRow.get(mapping.sourceRows[0]);
      assert.equal(addressText(a), mapping.address);
      assert.equal(a.locality, a.village.slice(0, -1));
    }
  }
  assert.deepEqual([all.size, villages, aliases, missing, squares, mappings], [231467, 277, 3285, 6223, 642, 35]);
});
