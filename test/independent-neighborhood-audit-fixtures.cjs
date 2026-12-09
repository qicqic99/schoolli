const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildMetricInventory, writeMetricArtifacts } = require('../scripts/estimated-neighborhoods/metric-inventory.cjs');
const { buildFeatureCollection } = require('../scripts/estimated-neighborhoods/collection.cjs');
const { publishCollection } = require('../scripts/estimated-neighborhoods/publisher.cjs');
const { toCrs84, fromCrs84 } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Fixture production uses public exporter interfaces. The system under test is
// exclusively the independent CLI; expected failures come from worked geometry.
function fixture(directory, polygons) {
  const ring = [[190000, 2600000], [220000, 2600000], [220000, 2640000], [190000, 2640000]];
  const city = { groups: [{ name: '測試里', neis: [1], ring,
    sites: polygons.map(() => [190000, 2600000, 1, 0]),
    cells: polygons.map((polygon, index) => [index, polygon.flatMap(([x, y]) => [(x - 190000) * 100, (y - 2600000) * 100])]),
  }] };
  const cityPath = path.join(directory, 'city.json');
  fs.writeFileSync(cityPath, JSON.stringify(city));
  const sources = { city_data: { sha256: sha(fs.readFileSync(cityPath)) }, addresses: { sha256: sha(fs.readFileSync('data/addresses.json')) }, villages: { sha256: sha(fs.readFileSync('data/villages.json')) } };
  const inventory = buildMetricInventory(city, null, sources);
  const collection = buildFeatureCollection(city, null, sources, inventory);
  const output = path.join(directory, 'fixture.geojson');
  collection.metadata.metric_artifacts = writeMetricArtifacts(output, inventory);
  publishCollection(output, collection, { cityData: city, expectedMetric: new Map(inventory.normalized.entries.map(entry => [JSON.stringify([entry.village, entry.neighborhood]), entry.polygons])) });
  return { output, cityPath, ring };
}
function audit(f, directory, suffix) {
  const report = path.join(directory, `${suffix}.json`);
  const result = spawnSync(process.execPath, ['scripts/audit-neighborhoods.cjs', '--geojson', f.output, '--city-data', f.cityPath, '--report', report, '--reference-prefix', path.join(directory, `${suffix}-reference`)], { encoding: 'utf8' });
  return { ...result, report: JSON.parse(fs.readFileSync(report)) };
}
function temporary(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-audit-geometry-'));
  try { run(directory); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test('獨立CLI檢出端點回轉吻合但長經緯直線內部偏移，接受加密成品', () => temporary(directory => {
  const ring = [[190000, 2600000], [220000, 2600000], [220000, 2640000], [190000, 2640000]];
  const f = fixture(directory, [ring]);
  const valid = audit(f, directory, 'densified');
  assert.equal(valid.status, 0, valid.stderr + JSON.stringify(valid.report.error));
  const collection = JSON.parse(fs.readFileSync(f.output));
  const endpoints = [...ring, ring[0]].map(toCrs84);
  endpoints.forEach((point, index) => assert.ok(Math.hypot(...fromCrs84(point).map((value, axis) => value - [...ring, ring[0]][index][axis])) < 0.000001));
  collection.features[0].geometry.coordinates = [endpoints];
  fs.writeFileSync(f.output, JSON.stringify(collection));
  const failed = audit(f, directory, 'unsegmented');
  assert.notEqual(failed.status, 0);
  assert.ok(failed.report.failed_feature.measurements.sampled_boundary_hausdorff_m > 0.001);
}));

test('獨立CLI臨近0.001m門檻會細分並穩定通過', () => temporary(directory => {
  const square = [[204500, 2623000], [204520, 2623000], [204520, 2623020], [204500, 2623020]];
  const f = fixture(directory, [square]);
  const collection = JSON.parse(fs.readFileSync(f.output));
  collection.features[0].geometry.coordinates = [[...square, square[0]].map(([x, y]) => toCrs84([x + 0.00095, y]))];
  fs.writeFileSync(f.output, JSON.stringify(collection));
  const result = audit(f, directory, 'near-threshold');
  assert.equal(result.status, 0, JSON.stringify(result.report.error));
  assert.ok(result.report.keys[0].normalized_to_output.refinement_rounds > 0);
  assert.ok(result.report.keys[0].normalized_to_output.sampled_boundary_hausdorff_m < 0.001);
}));
