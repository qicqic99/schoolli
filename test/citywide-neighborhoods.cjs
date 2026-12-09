const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildFeatureCollection } = require('../scripts/estimated-neighborhoods/collection.cjs');

const base = [204500, 2623000];
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function village(name, neis, cells, mask = rect(0, 0, 10, 10)) {
  return {
    name, neis, ring: mask.map(([x, y]) => [x + base[0], y + base[1]]),
    sites: cells.map(([n]) => [...base, n, 0]),
    cells: cells.map(([, ring], i) => [i, ring.flatMap(([x, y]) => [x * 100, y * 100])]),
  };
}

// Public collection boundary: the final collection must account for every registered key.
test('全市 collection 核銷有面、無種子和有種子裁空鍵，同號跨里各自保留', () => {
  const city = { groups: [
    village('甲里', [1, 2, 3], [[1, rect(1, 1, 2, 2)], [2, rect(20, 20, 1, 1)]]),
    village('乙里', [1], [[1, rect(4, 4, 2, 2)]]),
  ] };
  const collection = buildFeatureCollection(city, null, { kind: 'synthetic fixture' });
  assert.deepEqual(collection.metadata.scope, { type: 'citywide' });
  assert.deepEqual(collection.features.map(f => f.id).sort(), ['douliu/乙里/1', 'douliu/甲里/1']);
  assert.deepEqual(collection.metadata.counts, { registered_neighborhoods: 4, seeded_neighborhoods: 3, seed_count: 3, feature_count: 2, omitted_neighborhoods: 2 });
  assert.equal(collection.metadata.manifest.length, 4);
  assert.deepEqual(collection.metadata.omitted.map(o => [o.village, o.neighborhood, o.reason, o.seed_count]), [
    ['甲里', 2, 'no_positive_area_after_clip', 1], ['甲里', 3, 'no_seed', 0],
  ]);
  assert.deepEqual(collection.metadata.omitted[0].cell_stats.empty, [1]);
  assert.deepEqual(collection.metadata.villages.map(v => [v.village, v.counts.registered_neighborhoods, v.counts.seed_count, v.counts.feature_count]).sort(), [
    ['乙里', 1, 1, 1], ['甲里', 3, 2, 1],
  ]);
  const emitted = collection.features.map(f => `${f.properties.village}/${f.properties.neighborhood}`);
  const omitted = collection.metadata.omitted.map(o => `${o.village}/${o.neighborhood}`);
  assert.equal(new Set([...emitted, ...omitted]).size, 4);
  assert.equal(emitted.some(key => omitted.includes(key)), false);
});

test('逐里及全市面積明示重複覆蓋量，三重覆蓋計兩份並保留各鄰 Feature', () => {
  const g = village('三重里', [1, 2, 3, 4, 5], [
    [1, rect(1, 1, 2, 2)], [2, rect(1, 1, 2, 2)], [3, rect(1, 1, 2, 2)],
    [4, [[1, 1], [2, 1], [3, 1]]], [4, rect(10, 1, 2, 2)], [4, rect(20, 20, 2, 2)],
  ]);
  const collection = buildFeatureCollection({ groups: [g] }, null, { kind: 'synthetic fixture' });
  const expected = { mask_area_m2: 100, coverage_area_m2: 4, uncovered_area_m2: 96, multiplicity_excess_area_m2: 8 };
  assert.deepEqual(collection.metadata.villages[0].areas, expected);
  assert.deepEqual(collection.metadata.areas, expected);
  assert.equal(collection.metadata.overlap_measure.type, 'multiplicity_excess');
  assert.equal(collection.features.length, 3);
  assert.deepEqual(collection.metadata.villages[0].cell_stats, { positive_area: [0, 1, 2], degenerate: [3], pure_contact: [4], empty: [5] });
  assert.deepEqual(collection.metadata.villages[0].cell_counts, { positive_area: 3, degenerate: 1, pure_contact: 1, empty: 1 });
  assert.deepEqual(collection.metadata.cell_counts, { positive_area: 3, degenerate: 1, pure_contact: 1, empty: 1 });
});

