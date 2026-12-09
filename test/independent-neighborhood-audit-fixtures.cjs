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
function fixture(directory, polygons, duplicateVillage = false) {
  const ring = [[190000, 2600000], [220000, 2600000], [220000, 2640000], [190000, 2640000]];
  const city = { groups: [{ name: '測試里', neis: [1], ring,
    sites: polygons.map(() => [190000, 2600000, 1, 0]),
    cells: polygons.map((polygon, index) => [index, polygon.flatMap(([x, y]) => [(x - 190000) * 100, (y - 2600000) * 100])]),
  }] };
  if (duplicateVillage) city.groups.push({ ...city.groups[0], name: '重疊里' });
  const cityPath = path.join(directory, 'city.json');
  fs.writeFileSync(cityPath, JSON.stringify(city));
  const sources = { city_data: { sha256: sha(fs.readFileSync(cityPath)) }, addresses: { sha256: sha(fs.readFileSync('data/addresses.json')) }, villages: { sha256: sha(fs.readFileSync('data/villages.json')) } };
  const inventory = buildMetricInventory(city, null, sources);
  const collection = buildFeatureCollection(city, null, sources, inventory);
  const output = path.join(directory, 'fixture.geojson');
  collection.metadata.metric_artifacts = writeMetricArtifacts(output, inventory);
  publishCollection(output, collection, { cityData: city, selection: null, sources, inventory });
  return { output, cityPath, ring };
}
function audit(f, directory, suffix, env = process.env) {
  const report = path.join(directory, `${suffix}.json`);
  const result = spawnSync(process.execPath, ['scripts/audit-neighborhoods.cjs', '--geojson', f.output, '--city-data', f.cityPath, '--report', report, '--reference-prefix', path.join(directory, `${suffix}-reference`)], { encoding: 'utf8', env });
  return { ...result, report: fs.existsSync(report) ? JSON.parse(fs.readFileSync(report)) : null };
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

test('C locale 下失敗 CLI 仍輸出可讀 UTF-8 JSON 與 Markdown', () => temporary(directory => {
  const report = path.join(directory, '失敗.json');
  const result = spawnSync(process.execPath, ['scripts/audit-neighborhoods.cjs', '--geojson', path.join(directory, '不存在.geojson'), '--report', report], {
    encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '0', PYTHONCOERCECLOCALE: '0', LC_ALL: 'C' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.doesNotMatch(result.stderr, /UnicodeEncodeError/);
  assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).status, 'failed');
  assert.match(fs.readFileSync(report.replace(/\.json$/, '.md'), 'utf8'), /狀態：failed/);
  assert.equal(JSON.parse(result.stdout).status, 'failed');
}));

test('缺少 resource 的平台仍可在 C locale 完成獨立 CLI 與參考報告', () => temporary(directory => {
  const square = [[204500, 2623000], [204520, 2623000], [204520, 2623020], [204500, 2623020]];
  const f = fixture(directory, [square]);
  fs.writeFileSync(path.join(directory, 'sitecustomize.py'), [
    'import builtins', 'original_import = builtins.__import__',
    'def platform_import(name, *args, **kwargs):',
    "    if name == 'resource': raise ModuleNotFoundError('simulated platform without resource')",
    '    return original_import(name, *args, **kwargs)', 'builtins.__import__ = platform_import', '',
  ].join('\n'));
  const env = { ...process.env, PYTHONPATH: [directory, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONUTF8: '0', PYTHONCOERCECLOCALE: '0', LC_ALL: 'C' };
  const result = audit(f, directory, 'unsupported', env);
  assert.equal(result.status, 0, result.stderr || result.report?.error);
  assert.equal(result.report.status, 'passed');
  assert.equal(result.report.performance.peak_rss_kib, null);
  assert.equal(result.report.performance.peak_rss_status, 'unsupported');
  const referenceRun = JSON.parse(fs.readFileSync(path.join(directory, 'unsupported-reference.run.json'), 'utf8'));
  assert.equal(referenceRun.peak_rss_kib, null);
  assert.equal(referenceRun.peak_rss_status, 'unsupported');
  assert.match(fs.readFileSync(path.join(directory, 'unsupported.md'), 'utf8'), /狀態：passed/);
  assert.equal(JSON.parse(result.stdout).status, 'passed');
}));

test('近門檻七輪未穩定時仍交付失敗鍵、來源 cell 與最後量測', () => temporary(directory => {
  const square = [[204500, 2623000], [204520, 2623000], [204520, 2623020], [204500, 2623020]];
  const f = fixture(directory, [square]);
  const collection = JSON.parse(fs.readFileSync(f.output));
  collection.features[0].geometry.coordinates = [[...square, square[0]].map(([x, y]) => toCrs84([x + 0.001, y]))];
  fs.writeFileSync(f.output, JSON.stringify(collection));
  const result = audit(f, directory, 'unstable');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.report.error, /near-threshold sampling did not stabilize/);
  const failure = result.report.failed_feature;
  assert.equal(failure.feature_id, 'douliu/測試里/1');
  assert.deepEqual(failure.source_cell_indices, [0]);
  assert.equal(failure.reference.parts, 1);
  assert.equal(failure.output.parts, 1);
  assert.equal(failure.measurements.near_threshold, true);
  assert.ok(Number.isFinite(failure.measurements.sampled_boundary_hausdorff_m));
  assert.equal(failure.sampling.maximum_chord_m, 10 / 64);
  assert.equal(failure.sampling.refinement_rounds, 6);
  assert.equal(result.report.keys[0].failure.feature_id, failure.feature_id);
  assert.deepEqual(result.report.keys[0].failure.measurements, failure.measurements);
}));

test('獨立 CLI 核對逐里加總的品質面積，拒絕正負竄改及缺失欄位', () => temporary(directory => {
  const square = [[204500, 2623000], [204520, 2623000], [204520, 2623020], [204500, 2623020]];
  const f = fixture(directory, [square], true);
  const original = JSON.parse(fs.readFileSync(f.output));
  const valid = audit(f, directory, 'quality-valid');
  assert.equal(valid.status, 0, valid.report?.error);
  assert.equal(original.metadata.areas.coverage_area_m2, 800);
  assert.equal(valid.report.city.spatial_union.normalized.coverage_area_including_outside_m2, 400);
  for (const [label, mutate] of [
    ['city negative', m => { m.areas.coverage_area_m2 = -100; }],
    ['city positive', m => { m.areas.coverage_area_m2 += 1; }],
    ['city conditioned', m => { m.conditioned_areas.multiplicity_excess_area_m2 += 1; }],
    ['village inside', m => { m.villages[0].areas.inside_mask_area_m2 += 1; }],
    ['village blank', m => { m.villages[0].areas.uncovered_area_m2 = -200; }],
    ['village overlap', m => { m.villages[0].areas.multiplicity_excess_area_m2 += 1; }],
    ['village raw', m => { m.villages[0].raw_areas.coverage_area_m2 += 1; }],
    ['village conditioned', m => { m.villages[0].conditioned_areas.outside_mask_area_m2 += 1; }],
    ['village conditioned raw', m => { m.villages[0].conditioned_raw_areas.uncovered_area_m2 += 1; }],
    ['residual', m => { m.villages[0].raw_areas.coverage_partition_residual_m2 += 1; }],
    ['missing metric', m => { delete m.areas.coverage_area_m2; }],
  ]) {
    const damaged = structuredClone(original); mutate(damaged.metadata);
    fs.writeFileSync(f.output, JSON.stringify(damaged));
    const result = audit(f, directory, 'quality-damaged');
    assert.equal(result.status, 1, label);
    assert.match(result.report.error, /quality.*(mismatch|missing)/, label);
    assert.ok(result.report.declared_quality_validation.mismatches.length > 0, label);
  }
}));
