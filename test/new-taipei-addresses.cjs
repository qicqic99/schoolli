const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.NEW_TAIPEI_DATA_ROOT || path.resolve(__dirname, '../data');
// 每區里數、登記里鄰、有效筆數、來源筆數，順序依行政代碼。
const counts = [
    [126, 2502, 257254, 257283], // 板橋區
    [119, 2546, 198544, 198580], // 三重區
    [93, 2972, 202201, 202225], // 中和區
    [62, 1229, 101025, 101033], // 永和區
    [84, 1829, 191067, 191071], // 新莊區
    [69, 1469, 159790, 159805], // 新店區
    [42, 1036, 76626, 76631], // 樹林區
    [20, 433, 40991, 40991], // 鶯歌區
    [28, 607, 56154, 56162], // 三峽區
    [44, 742, 138598, 138600], // 淡水區
    [50, 1134, 119585, 119587], // 汐止區
    [34, 421, 17550, 17553], // 瑞芳區
    [47, 1230, 112242, 112245], // 土城區
    [38, 726, 81328, 81334], // 蘆洲區
    [21, 532, 45869, 45871], // 五股區
    [17, 458, 38033, 38033], // 泰山區
    [21, 480, 70548, 70552], // 林口區
    [8, 238, 12362, 12362], // 深坑區
    [12, 107, 3234, 3234], // 石碇區
    [7, 78, 2247, 2247], // 坪林區
    [13, 254, 15242, 15272], // 三芝區
    [9, 120, 3475, 3475], // 石門區
    [10, 194, 22001, 22001], // 八里區
    [12, 115, 2174, 2174], // 平溪區
    [12, 234, 3243, 3243], // 雙溪區
    [11, 194, 3818, 3818], // 貢寮區
    [15, 201, 9033, 9033], // 金山區
    [10, 185, 9510, 9510], // 萬里區
    [5, 43, 1666, 1666], // 烏來區
];

test('新北市門牌原始列完整分區，別名與排除均可追溯', () => {
  let total = 0, scientific = 0, omitted = 0, aliases = 0;
  const seen = new Uint8Array(1995593);
  const exclusions = [0, 0, 0];
  for (const [i, expected] of counts.entries()) {
    const code = String(65000010 + i * 10);
    const raw = loadInput(path.join(root, 'regions', code, 'input.json.gz'));
    assert.equal(raw.config.region.code, code);
    assert.equal(raw.config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(raw.sources.addresses.sha256, '4a2484528a61922ec0ea6d41f9039452d17a52c188c58f0d09ac49a7bfc16726');
    for (const row of raw.addresses) {
      assert.equal(row.regionCode, code);
      assert.equal(row.countyCode, '65000');
      assert.ok(row.sourceRow >= 2 && seen[row.sourceRow] === 0);
      seen[row.sourceRow] = 1;
      total++;
      if (row.sourceX || row.sourceY) {
        scientific++;
        for (const axis of ['x', 'y']) {
          const original = row['source' + axis.toUpperCase()];
          if (original) {
            assert.match(original, /e/i);
            assert.doesNotMatch(row[axis], /e/i);
            assert.equal(Number(row[axis]), Number(original));
          }
        }
      }
    }
    const input = applySourceExceptions(raw);
    for (const item of input.sourceExclusions?.records || []) {
      const fields = item.fields;
      if (!fields.x && !fields.y) exclusions[0] += item.actualCount;
      else if (fields.neighborhood === '000') exclusions[1] += item.actualCount;
      else {
        assert.equal(code, '65000210');
        assert.ok(['金美里', '美田里'].includes(fields.village));
        exclusions[2] += item.actualCount;
      }
    }
    const byName = new Map(input.villages.map(v => [v.name, v.code]));
    omitted += raw.villages.length - byName.size;
    for (const a of raw.config.aliases) {
      const count = input.addresses.filter(r => r.village === a.from).length;
      assert.equal(count, a.expectedCount);
      aliases += count;
      byName.set(a.from, byName.get(a.to));
    }
    const units = new Set();
    for (const row of input.addresses) {
      const v = byName.get(row.village);
      assert.ok(v && +row.neighborhood > 0);
      units.add(v + '/' + Number(row.neighborhood));
    }
    assert.deepEqual([input.villages.length, units.size, input.addresses.length, raw.addresses.length], expected);
  }
  assert.equal(total, 1995591);
  assert.deepEqual(exclusions, [175, 2, 4]);
  assert.deepEqual([scientific, aliases, omitted], [541, 5817, 17]);
});
