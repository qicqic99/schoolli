const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let directory, geojson;
before(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-independent-audit-'));
  geojson = path.join(directory, 'city.geojson');
  const result = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--output', geojson], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
after(() => { if (directory) fs.rmSync(directory, { recursive: true, force: true }); });

function audit(filename, suffix) {
  const report = path.join(directory, `${suffix}.json`);
  const result = spawnSync(process.execPath, ['scripts/audit-neighborhoods.cjs', '--geojson', filename, '--report', report, '--reference-prefix', path.join(directory, `${suffix}-reference`)], { encoding: 'utf8' });
  return { ...result, report: fs.existsSync(report) ? JSON.parse(fs.readFileSync(report)) : null };
}

test('獨立驗收 CLI 重算全市來源並交付逐鄰、逐里與全市報告', () => {
  const result = audit(geojson, 'valid');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report.status, 'passed');
  assert.deepEqual(result.report.counts, { villages: 40, registered: 835, features: 829, omitted: 6, source_cells: 44769, polygons: 313, multipolygons: 516, parts: 2833, holes: 5284 });
  assert.equal(result.report.keys.length, 835);
  assert.equal(result.report.villages.length, 40);
  assert.ok(result.report.city.spatial_union.output.coverage_inside_mask_area_m2 > 0);
  assert.ok(result.report.maxima.sampled_boundary_hausdorff_m.value < 0.001);
  assert.equal(result.report.artifacts.length, 3);
  assert.equal(result.report.sampling.maximum_chord_m, 10);
  assert.equal(result.report.sampling.maximum_chord_deviation_m, 0.0001);
  assert.ok(result.report.sampling.quarter_points_checked > 0);
  assert.ok(result.report.sampling.interior_probes_checked > 0);
});

function damaged(suffix, mutate) {
  const collection = JSON.parse(fs.readFileSync(geojson));
  mutate(collection);
  const filename = path.join(directory, `${suffix}.geojson`);
  fs.writeFileSync(filename, JSON.stringify(collection));
  return filename;
}

test('改成官方界標示時獨立驗收失敗', () => {
  const filename = damaged('label', collection => { collection.features[0].properties.boundary_type = '官方鄰界'; });
  const result = audit(filename, 'label');
  assert.notEqual(result.status, 0);
  assert.match(result.report.error, /boundary_type/);
});

test('遺漏有面登記鍵時獨立驗收失敗', () => {
  const filename = damaged('missing-key', collection => { collection.features.pop(); });
  const result = audit(filename, 'missing-key');
  assert.notEqual(result.status, 0);
  assert.match(result.report.error, /partition/);
});

test('缺少附檔校驗值時獨立驗收失敗', () => {
  const filename = damaged('missing-hash', collection => { delete collection.metadata.metric_artifacts.artifacts[0].sha256; });
  const result = audit(filename, 'missing-hash');
  assert.notEqual(result.status, 0);
  assert.match(result.report.error, /sha256|SHA/);
});

test('幾何變更位置時拒絕並記錄失敗鍵、來源cell與實際偏差', () => {
  const filename = damaged('geometry', collection => {
    function offset(coordinates) {
      return typeof coordinates[0] === 'number' ? [coordinates[0] + 0.001, coordinates[1]] : coordinates.map(offset);
    }
    collection.features[0].geometry.coordinates = offset(collection.features[0].geometry.coordinates);
  });
  const result = audit(filename, 'geometry');
  assert.notEqual(result.status, 0);
  assert.equal(result.report.failed_feature.feature_id, 'douliu/三光里/1');
  assert.equal(result.report.failed_feature.source_cell_indices.length, 43);
  assert.ok(result.report.failed_feature.measurements.sampled_boundary_hausdorff_m > 0.001);
});
