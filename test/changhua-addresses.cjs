const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { validateFields } = require('../scripts/region-builder/validate.cjs');
const { polygonsOf } = require('../scripts/region-builder/geometry.cjs');
const toDegrees = require('../scripts/projection.cjs');

const root = process.env.CHANGHUA_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [
  [73,1343,90664], [31,593,29981], [32,592,35277], [8,141,6051], [14,240,12950],
  [22,277,15971], [14,267,14276], [18,310,17280], [15,288,8868], [41,806,50630],
  [25,426,19791], [22,339,15014], [16,271,12308], [22,269,10484], [20,270,15132],
  [24,330,11235], [24,298,13261], [17,189,5243], [15,192,13598], [27,375,17359],
  [20,218,10747], [17,252,10921], [26,348,11273], [15,194,4393], [14,184,5339], [19,246,8975],
];

// Check inverse projection against untouched NLSC lon/lat rings, independently of the builder.
function inside(x, y, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a,b] = ring[j], [c,d] = ring[i];
    if ((b > y) !== (d > y) && x < (c-a)*(y-b)/(d-b)+a) hit = !hit;
  }
  return hit;
}

test('彰化 26 區來源列、鄰別例外、缺字與 TM2 121 落點', () => {
  const seen = new Uint8Array(467023);
  const excluded = [];
  let blank = 0, noStreet = 0, aliases = 0, mappings = 0, totalInside = 0;
  for (const [i, expected] of counts.entries()) {
    const code = String(10007010 + 10*i);
    const dir = path.join(root, 'regions', code);
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(fs.readFileSync(path.join(dir,'config.json')));
    assert.deepEqual(raw.config, config);
    assert.equal(config.region.code, code);
    assert.equal(raw.sources.addresses.sha256, 'c003b6d61bf1ecef07889970e7dcf6f84fbf06f05701f5ce736d1aa1c314df70');
    assert.equal(raw.sources.villages.sha256, sources.villages.sha256);
    for (const row of raw.addresses) {
      assert.equal(seen[row.sourceRow-2]++, 0);
      assert.equal(Object.keys(row).length, 12);
      if (!row.street && !row.locality) {
        noStreet++;
        if (!row.lane && !row.alley && !row.number) blank++;
      }
    }
    const input = applySourceExceptions(raw);
    validateFields(input);
    for (const e of input.sourceExclusions?.records || []) {
      assert.equal(e.fields.neighborhood, '0');
      excluded.push(e.sourceRow);
    }
    mappings += config.schoolAddressMappings?.length || 0;
    const names = new Map(config.aliases.map(a => [a.from,a.to]));
    const boundaries = new Map(input.villages.map(v => [v.name,polygonsOf(v.geometry)]));
    const units = new Set();
    let hits = 0;
    for (const row of input.addresses) {
      const village = names.get(row.village) || row.village;
      if (names.has(row.village)) aliases++;
      units.add(village + '/' + row.neighborhood);
      const [x,y] = toDegrees(+row.x,+row.y);
      if (boundaries.get(village).some(poly => inside(x,y,poly[0]) && !poly.slice(1).some(h => inside(x,y,h)))) hits++;
    }
    assert.deepEqual([boundaries.size, units.size, input.addresses.length], expected);
    assert.ok(hits / expected[2] > 0.9, code);
    totalInside += hits;
    console.log(code, hits, expected[2]);
  }
  assert.ok(seen.every(n => n === 1));
  assert.deepEqual(excluded, [308945,447075]);
  assert.deepEqual([noStreet,blank,aliases,mappings], [42,3,11306,6]);
  assert.equal(totalInside, 455812);
});
