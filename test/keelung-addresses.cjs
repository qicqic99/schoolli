const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.KEELUNG_DATA_ROOT || path.resolve(__dirname, '../data');

test('11510 十欄門牌逐列保留，原始地名可還原，只排除西定里空鄰', () => {
  const seen = new Set();
  const counts = [33475, 26373, 19496, 21622, 24118, 40683, 26670];
  for (const [i, count] of counts.entries()) {
    const code = String(10017010 + 10 * i);
    const dir = path.join(root, 'regions', code);
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    assert.deepEqual(raw.config, config);
    assert.equal(sources.addresses.sha256, 'c4b448903497316432566df7bbeaf685a7faaa6a2965aca3deb7fc872f29b67b');
    assert.equal(raw.sources.addresses.sha256, sources.addresses.sha256);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(raw.addresses.length, count);
    for (const a of raw.addresses) {
      seen.add(a.sourceRow);
      assert.equal(a.sourceCountyName, '基隆市');
      assert.equal(a.sourceRegionName, config.region.name);
      assert.equal(a.countyCode, '10017');
      assert.equal(a.regionCode, code);
      assert.equal(a.locality, '');
      assert.equal(typeof a.x, 'string');
      assert.equal(typeof a.y, 'string');
      if (a.sourceRow === 2) assert.deepEqual([a.number, a.x, a.y], ['３９１號', '327160.51', '2782685.08']);
    }
    const input = applySourceExceptions(raw);
    assert.equal(input.villages.length, [26, 20, 13, 29, 24, 25, 20][i]);
    assert.equal(input.addresses.length, count - Number(i === 4));
    assert.ok(input.addresses.every(a => Number(a.neighborhood) > 0));
    if (i === 4) {
      const [excluded] = input.sourceExclusions.records;
      assert.equal(excluded.sourceRow, 121747);
      assert.equal(excluded.fields.neighborhood, '');
      assert.equal(excluded.address, '西定路315號');
    }
  }
  assert.equal(seen.size, 192437);
  for (let i = 2; i <= 192438; i++) assert.ok(seen.has(i));
});
