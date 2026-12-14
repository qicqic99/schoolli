const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.TAOYUAN_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [
  ['桃園區', 85, 1794, 226994],
  ['中壢區', 91, 2001, 218778],
  ['大溪區', 28, 679, 39448],
  ['楊梅區', 41, 1005, 82059],
  ['蘆竹區', 39, 690, 78979],
  ['大園區', 22, 431, 51929],
  ['龜山區', 36, 918, 110846],
  ['八德區', 52, 1377, 92288],
  ['龍潭區', 32, 906, 55379],
  ['平鎮區', 46, 1487, 90985],
  ['新屋區', 23, 271, 20837],
  ['觀音區', 24, 419, 38695],
  ['復興區', 10, 125, 3525],
];

test('桃園市 115 年 10 月門牌保留原始代碼、11 欄文字與所有來源列', () => {
  const seen = new Uint8Array(1110744);
  let mappings = 0;
  for (const [i, [name, villages, units, records]] of counts.entries()) {
    const code = String(68000010 + 10 * i);
    const dir = path.join(root, 'regions', code);
    const input = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(fs.readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(input.config, config);
    assert.deepEqual(config.region, { code, name, countyCode: '68000', countyName: '桃園市' });
    assert.equal(config.addressRegionCode, String(6800100 + 100 * i));
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(sources.addresses.sha256, 'f60d05d779cf58454288e5753827e00f0c111389f330d0c8d6d701e836ecd530');
    assert.equal(input.sources.villages.version, 'VILLAGE_NLSC_1151126');
    assert.equal(input.villages.length, villages);
    assert.equal(input.addresses.length, records);
    const names = new Set(input.villages.map(v => v.name));
    const registered = new Set();
    for (const row of input.addresses) {
      assert.equal(row.sourceCountyCode, '68');
      assert.equal(row.countyCode, '68000');
      assert.equal(row.regionCode, config.addressRegionCode);
      assert.ok(names.has(row.village));
      assert.ok(Number(row.neighborhood) > 0);
      assert.ok(row.sourceRow >= 2 && row.sourceRow < seen.length);
      assert.equal(seen[row.sourceRow]++, 0);
      registered.add(row.village + '/' + Number(row.neighborhood));
      for (const key of ['neighborhood', 'street', 'locality', 'lane', 'alley', 'number', 'x', 'y'])
        assert.equal(typeof row[key], 'string');
    }
    assert.equal(registered.size, units);
    for (const m of config.schoolAddressMappings || []) {
      const hits = input.addresses.filter(r => addressText(r) === m.address);
      assert.deepEqual(hits.map(r => r.sourceRow), m.sourceRows);
      mappings++;
    }
    if (!i) {
      const row = input.addresses[0];
      assert.deepEqual([row.neighborhood, row.number, row.x, row.y], ['015', '１７５之２號', '282372.090', '2766451.470']);
      assert.ok(input.addresses.some(r => r.number.includes('樓')));
    }
  }
  assert.equal(mappings, 2);
  assert.ok(seen.subarray(2).every(n => n === 1));
});
