const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.TAINAN_DATA_ROOT || path.resolve(__dirname, '../data');
const admin = JSON.parse(gunzipSync(readFileSync(path.resolve(__dirname, '../data/administration/input.json.gz'))));
const districts = admin.regions.filter(r => r.countyCode === '67000');
const renumbering = require('../scripts/tainan-renumbering.json');

test('臺南 37 區對齊全國行政快照，逐列保留 CSV 與改編前里鄰', () => {
  assert.equal(districts.length, 37);
  const fields = 'countyCode regionCode village neighborhood street locality lane alley number x y'.split(' ');
  const excluded = [];
  const oldUnits = [null, '東5', '東4', '東3', '東7', '東6', '東8', '東9', '西1', '西2', '西3', '西4', '西5', '東2', '東1'];
  const moved = renumbering.map(() => 0);
  let next = 2, changed = 0, aliases = 0, mappings = 0, collected = 0;
  for (const { code, name } of districts) {
    const folder = path.join(root, 'regions', code);
    const input = loadInput(path.join(folder, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(readFileSync(path.join(folder, 'config.json')));
    assert.deepEqual(config, input.config);
    assert.equal(config.region.name, name);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(config.addressRegionCode, '670' + code.slice(5) + '0');
    assert.equal(sources.addresses.sha256, '93dd7780f59a7d70f01bf08e9e4ad3c2e0458e1a4968671fabea64fae7f121c2');
    assert.equal(input.sources.villages.sha256, admin.sources.villages.sha256);
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources)) {
      assert.ok(cacheDirectory);
      assert.deepEqual(source, input.sources[key]);
    }
    const villages = rows => rows.map(v => v.code + v.name).sort();
    assert.deepEqual(villages(input.villages), villages(admin.villages.filter(v => v.regionCode === code)));
    const start = next;
    for (const row of input.addresses) {
      assert.equal(row.sourceRow, next++);
      assert.equal(row.regionCode, config.addressRegionCode);
      assert.ok(fields.every(k => typeof row[k] === 'string'));
      if (row.sourceVillage === row.village) {
        const doorplate = addressText(row).normalize('NFKC').replace(/號.*/, '號');
        const found = renumbering.flatMap((m, i) => m.regionCode === row.regionCode && m.village === row.village
          && m.from === row.sourceNeighborhood && m.to === row.neighborhood
          && (!m.doorplates || m.doorplates.includes(doorplate)) ? [i] : []);
        assert.equal(found.length, 1, addressText(row));
        moved[found[0]]++;
      } else if (row.sourceVillage) {
        assert.equal(row.sourceVillage, '東西庄里');
        assert.equal(code, '67000100');
        assert.equal(row.village[0] + row.neighborhood, oldUnits[row.sourceNeighborhood]);
        changed++;
      }
    }
    for (const mapping of config.schoolAddressMappings || []) {
      assert.equal(addressText(input.addresses[mapping.sourceRows[0] - start]), mapping.address);
      mappings++;
    }
    const valid = applySourceExceptions(input);
    collected += valid.addresses.length;
    excluded.push(...(valid.sourceExclusions?.records || []).map(r => r.sourceRow));
    for (const alias of config.aliases) {
      assert.equal(valid.addresses.filter(r => r.village === alias.from).length, alias.expectedCount);
      aliases += alias.expectedCount;
    }
  }
  // 國平里 1,218 筆、大學里與德高里 814 筆、沙崙里 66 筆，逐項筆數取自民政局對照表。
  assert.deepEqual(moved, renumbering.map(m => m.records));
  assert.equal(moved.reduce((a, b) => a + b), 2098);
  assert.deepEqual(excluded.sort(), [373912, 644810, 797250, 797252]);
  assert.deepEqual([next - 2, collected, changed, aliases, mappings], [847103, 847099, 618, 3790, 49]);
});
