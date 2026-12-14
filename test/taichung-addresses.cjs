const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const {
  applySourceExceptions,
} = require('../scripts/region-builder/source-exceptions.cjs');
const { validateFields } = require('../scripts/region-builder/validate.cjs');
const project = require('../scripts/projection.cjs');
const root =
  process.env.TAICHUNG_DATA_ROOT || path.resolve(__dirname, '../data');

test('臺中市 115 年 11 月全部來源列可追溯，TM2 121 與原始經緯度吻合', () => {
  const counts = [
    14822, 38296, 70236, 68733, 87838, 146153, 91735, 156411, 61759, 18066,
    26824, 37430, 45088, 34838, 19855, 23949, 41843, 36233, 9100, 4619, 11190,
    5997, 38595, 21294, 33520, 25076, 84576, 81908, 4186,
  ];
  const seen = new Uint8Array(1340172);
  const excluded = [];
  let records = 0,
    villages = 0,
    mappings = 0,
    maxError = 0;
  for (const [i, n] of counts.entries()) {
    const code = String(66000010 + i * 10);
    const dir = path.join(root, 'regions', code);
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(
      fs.readFileSync(path.join(dir, 'config.json')),
    );
    assert.deepEqual(raw.config, config);
    assert.equal(config.region.code, code);
    assert.equal(
      sources.addresses.sha256,
      '76af583f26aa4c28e0881d186b2869737543aca83c5b9f36add7e1a5c031fec2',
    );
    assert.equal(raw.sources.addresses.date, '2026-11');
    assert.equal(raw.addresses.length, n);
    for (const row of raw.addresses) {
      assert.equal(seen[row.sourceRow], 0);
      seen[row.sourceRow] = 1;
      assert.equal(row.sourceCountyCode, '66');
      assert.equal(row.regionCode, config.addressRegionCode);
      assert.equal(typeof row.longitude, 'string');
      assert.equal(typeof row.latitude, 'string');
      const [lon, lat] = project(+row.x, +row.y);
      maxError = Math.max(
        maxError,
        Math.abs(lon - row.longitude),
        Math.abs(lat - row.latitude),
      );
    }
    const input = applySourceExceptions(raw);
    validateFields(input);
    records += input.addresses.length;
    villages += input.villages.length;
    mappings += config.schoolAddressMappings?.length || 0;
    excluded.push(
      ...(input.sourceExclusions?.records || []).map((x) => x.sourceRow),
    );
  }
  assert.ok(seen.subarray(2).every((x) => x === 1));
  assert.deepEqual(
    excluded.sort((a, b) => a - b),
    [53120, 53121, 53122, 99931, 123356, 224483, 916851, 994002, 994003],
  );
  assert.deepEqual([records, villages, mappings], [1340161, 625, 5]);
  assert.ok(maxError < 0.00001, 'maximum coordinate difference ' + maxError);
});
