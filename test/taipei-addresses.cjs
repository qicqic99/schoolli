const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');
const {
  applySourceExceptions,
} = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.TAIPEI_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [
  ['松山區', 33, 763, 85094],
  ['信義區', 41, 913, 95933],
  ['大安區', 53, 1026, 130150],
  ['中山區', 42, 870, 139333],
  ['中正區', 31, 582, 74376],
  ['大同區', 25, 525, 61617],
  ['萬華區', 36, 730, 87267],
  ['文山區', 43, 1019, 106274],
  ['南港區', 20, 461, 52687],
  ['內湖區', 39, 916, 117968],
  ['士林區', 51, 995, 109286],
  ['北投區', 42, 824, 99300],
];

test('臺北市 11 欄逐層門牌完整保留，僅排除明興里空鄰別一列', () => {
  const seen = new Uint8Array(1159288);
  let mappings = 0;
  for (const [index, [name, villages, units, records]] of counts.entries()) {
    const code = String(63000010 + index * 10);
    const dir = path.join(root, 'regions', code);
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(
      fs.readFileSync(path.join(dir, 'config.json')),
    );
    assert.deepEqual(raw.config, config);
    assert.deepEqual(config.region, {
      code,
      name,
      countyCode: '63000',
      countyName: '臺北市',
    });
    assert.equal(config.addressRegionCode, code);
    assert.deepEqual(config.aliases, []);
    assert.equal(
      sources.addresses.sha256,
      'd9f15cd5e77e19bd21dea5e87876fc140a48248b68c987ce565806effce42beb',
    );
    assert.equal(
      sources.villages.sha256,
      '7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb',
    );
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources))
      assert.deepEqual(raw.sources[key], source);
    assert.equal(raw.villages.length, villages);
    const input = applySourceExceptions(raw);
    assert.equal(input.addresses.length, records);
    const registered = new Set();
    for (const row of raw.addresses) {
      assert.equal(seen[row.sourceRow], 0);
      seen[row.sourceRow] = 1;
      assert.equal(row.regionCode, code);
      assert.equal(row.countyCode, '63000');
      assert.equal(Object.keys(row).length, 12);
      if (row.sourceRow === 688895) {
        assert.equal(row.neighborhood, '');
        assert.equal(row.village, '明興里');
        assert.equal(addressText(row), '木柵路二段161巷25號四樓');
        assert.equal(input.sourceExclusions.excludedRecords, 1);
      } else {
        assert.match(row.neighborhood, /^\d{3}$/);
        registered.add(row.village + '/' + Number(row.neighborhood));
      }
    }
    assert.equal(registered.size, units);
    for (const m of config.schoolAddressMappings || []) {
      const row = input.addresses.find((r) => r.sourceRow === m.sourceRows[0]);
      assert.equal(addressText(row), m.address);
      assert.ok(
        m.directoryAddress
          .replace(/([1-9])段/, (_, i) => '零一二三四五六七八九'[i] + '段')
          .endsWith(m.address),
      );
      mappings++;
    }
  }
  assert.ok(seen.subarray(2).every(Boolean));
  assert.equal(mappings, 38);
});
