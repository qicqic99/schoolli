const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadInput, sha256 } = require('../scripts/region-builder/input.cjs');
const { validateFields } = require('../scripts/region-builder/validate.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const data = process.env.NANTOU_DATA_ROOT || path.resolve(__dirname, '../data');
const sourceHash = '0e07c38270e77d9944d11cf3e2f2d472cbce5255fd21d13e16cf964910d71363';
const counts = [43168, 35009, 39630, 22133, 4287, 12543, 6255, 4967, 5671, 7042, 7429, 4583, 5914];

test('南投 13 區逐欄還原原始 CSV，包括 BOM、原始鄉鎮名稱、括註與換行', () => {
  const rows = ['\uFEFF省市縣市,鄉鎮市區,村里,鄰,街或路段,地區,巷,弄,號,橫座標,縱座標'];
  let mappings = 0;
  for (const [index, count] of counts.entries()) {
    const code = String(10008010 + index * 10);
    const dir = path.join(data, 'regions', code);
    const input = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(fs.readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(input.config, config);
    assert.equal(input.sources.addresses.sha256, sourceHash);
    for (const [name, { cacheDirectory, ...meta }] of Object.entries(sources))
      assert.deepEqual(input.sources[name], meta);
    validateFields(input);
    assert.equal(config.region.code, code);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(input.addresses.length, count);
    const byRow = new Map();
    for (const r of input.addresses) {
      assert.equal(r.sourceCounty, '南投縣');
      assert.equal(r.sourceRegion, config.region.name);
      assert.equal(rows[r.sourceRow - 1], undefined);
      rows[r.sourceRow - 1] = [r.sourceCounty, r.sourceRegion, r.village, r.neighborhood,
        r.street, r.locality, r.lane, r.alley, r.number, r.x, r.y].join(',');
      byRow.set(r.sourceRow, r);
    }
    for (const mapping of config.schoolAddressMappings || []) {
      mappings++;
      assert.equal(mapping.expectedCount, 1);
      assert.equal(addressText(byRow.get(mapping.sourceRows[0])), mapping.address);
    }
  }
  assert.equal(mappings, 34);
  assert.equal(rows.length, 198632);
  assert.equal(sha256(Buffer.from(rows.join('\r\n') + '\r\n')), sourceHash);
});
