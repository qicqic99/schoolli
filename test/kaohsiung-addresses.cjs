const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { validateFields, validateGeometry } = require('../scripts/region-builder/validate.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const data = process.env.KAOHSIUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [
  14467, 72463, 101570, 100434, 161167, 35368, 21483, 87903, 86491, 8755,
  58838, 154576, 25241, 50030, 15843, 16916, 48050, 23145, 42390, 24502,
  12827, 2447, 10466, 19655, 13655, 9504, 4237, 5992, 13490, 16329,
  14109, 5987, 2615, 4636, 4146, 568, 1397, 964,
];

test('高雄 115 年 12 月門牌保留連續來源列、原碼、補零鄰、全形地址與小數文字', async () => {
  let row = 2, villages = 0, omitted = 0, mappings = 0;
  const widths = [0, 0, 0, 0];
  for (const [index, count] of counts.entries()) {
    const code = String(64000010 + 10 * index);
    const raw = loadInput(path.join(data, 'regions', code, 'input.json.gz'));
    const input = applySourceExceptions(raw);
    assert.equal(input.config.region.code, code);
    assert.equal(input.sources.addresses.sha256, '9d1d724dba96c8cbc9f9f4667c3e19dac3db74b8fe0b1dd813b7de8a76aad658');
    assert.equal(input.sources.villages.version, 'VILLAGE_NLSC_1151126');
    assert.equal(input.addresses.length, count);
    assert.equal(raw.addresses.length, count);
    validateFields(input);
    await validateGeometry(input.villages);
    villages += input.villages.length;
    omitted += raw.villages.length - input.villages.length;
    for (const record of input.addresses) {
      assert.equal(record.sourceRow, row++);
      assert.equal(record.sourceCountyCode, '64');
      assert.equal(record.regionCode, String(6400100 + 100 * index));
      assert.match(record.neighborhood, /^\d{1,3}$/);
      widths[record.neighborhood.length]++;
      assert.ok(record.street || record.locality);
    }
    if (index === 0) {
      const first = input.addresses[0];
      assert.deepEqual([first.neighborhood, first.number, first.x, first.y], ['001', '１１０號', '176205.163', '2503011.609']);
    }
    if (index === 1) assert.deepEqual(input.config.aliases.map(a => [a.from, a.expectedCount]), [['北美術館', 11562], ['南美術館', 8540]]);
    if (index === 11) {
      const shape = input.villages.find(v => v.name === '國光里').geometry;
      assert.equal(shape.type, 'MultiPolygon');
      assert.deepEqual(shape.coordinates.map(p => p[0].length), [19, 32]);
      assert.deepEqual(shape.coordinates[0][0][0], shape.coordinates[1][0][0]);
    }
    for (const mapping of input.config.schoolAddressMappings || []) {
      ++mappings;
      const source = input.addresses.find(r => r.sourceRow === mapping.sourceRows[0]);
      assert.equal(addressText(source), mapping.address);
    }
  }
  assert.deepEqual(widths, [0, 7, 5, 1292644]);
  assert.deepEqual([row - 2, villages, omitted, mappings], [1292656, 893, 11, 6]);
});
