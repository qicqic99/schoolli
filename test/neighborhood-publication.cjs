const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildFeatureCollection } = require('../scripts/estimated-neighborhoods/collection.cjs');
const { publishCollection } = require('../scripts/estimated-neighborhoods/publisher.cjs');
const base = [204500, 2623000];
const rect = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
function fixture(polygons = [rect(0, 0, 20, 20)]) {
  const group = { name: '測試里', neis: [1], ring: rect(base[0] - 10, base[1] - 10, 100, 100), sites: polygons.map(() => [...base, 1, 0]), cells: polygons.map((ring, i) => [i, ring.flatMap(([x, y]) => [x * 100, y * 100])]) };
  const cityData = { groups: [group] };
  return { cityData, collection: buildFeatureCollection(cityData, { village: group.name, neighborhood: 1 }, { kind: 'synthetic fixture' }) };
}
function temporary(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-publication-'));
  try { run(dir); } finally { fs.rmSync(dir, { recursive: true }); }
}
const fixtureContext = cityData => ({ cityData, selection: { village: cityData.groups[0].name, neighborhood: 1 }, sources: { kind: 'synthetic fixture' } });
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('發布入口固定鍵序、環起點與方向，兩次完整成品位元組相同', () => temporary(dir => {
  const { cityData, collection } = fixture([rect(0, 0, 20, 2), rect(0, 18, 20, 2), rect(0, 2, 2, 16), rect(18, 2, 2, 16), rect(8, 8, 2, 2)]);
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, fixtureContext(cityData));
  const first = fs.readFileSync(output);
  const shuffled = JSON.parse(JSON.stringify(collection));
  shuffled.metadata.sources = { z: 2, a: 1 };
  collection.metadata.sources = { a: 1, z: 2 };
  publishCollection(output, collection, { ...fixtureContext(cityData), sources: { a: 1, z: 2 } });
  const expected = fs.readFileSync(output);
  shuffled.features[0].geometry.coordinates.reverse();
  shuffled.features[0].geometry.coordinates = shuffled.features[0].geometry.coordinates.map(polygon => polygon.map(input => {
    const ring = input.slice(0, -1).reverse();
    ring.push(ring.shift()); ring.push(ring[0]);
    return ring;
  }));
  publishCollection(output, shuffled, { ...fixtureContext(cityData), sources: { a: 1, z: 2 } });
  assert.equal(sha(fs.readFileSync(output)), sha(expected));
  const saved = JSON.parse(first);
  assert.equal(saved.metadata.libraries.jsts, '2.12.1');
  assert.equal(saved.metadata.serialization.encoding, 'UTF-8');
  assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
}));

test('讀回最終成品無效時停止、清理暫存並保留前版原位元組', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, fixtureContext(cityData));
  const previous = fs.readFileSync(output);
  const invalid = JSON.parse(JSON.stringify(collection));
  const ring = invalid.features[0].geometry.coordinates[0];
  [ring[1], ring[2]] = [ring[2], ring[1]];
  assert.throws(() => publishCollection(output, invalid, fixtureContext(cityData)), /測試里.*1.*(無效|自交)/);
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, ['-e', "require('./scripts/export-neighborhoods.cjs').writeCollection(process.argv[1], JSON.parse(process.argv[2]), {cityData: JSON.parse(process.argv[3]), selection: {village: '測試里', neighborhood: 1}, sources: {kind: 'synthetic fixture'}})", output, JSON.stringify(invalid), JSON.stringify(cityData)], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /測試里.*1.*無效/);
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.equal(JSON.parse(fs.readFileSync(output)).type, 'FeatureCollection');
  assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
}));

test('長邊端點回轉正確但經緯直線中點偏移時，決定性加密米制邊', () => {
  const { toCrs84, fromCrs84, toGeoJsonGeometry } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
  const ring = [...rect(190000, 2600000, 30000, 40000), [190000, 2600000]];
  const start = toCrs84(ring[0]), end = toCrs84(ring[1]);
  assert.ok(Math.hypot(...fromCrs84(start).map((v, i) => v - ring[0][i])) < 1e-6);
  const naiveMidpoint = fromCrs84(start.map((v, i) => (v + end[i]) / 2));
  assert.ok(Math.abs(naiveMidpoint[1] - 2600000) > .001);
  const output = toGeoJsonGeometry([[ring]]).coordinates[0];
  assert.ok(output.length > 5);
  for (let i = 1; i < output.length; i++) {
    for (const fraction of [.25, .5, .75]) {
      const [x, y] = fromCrs84(output[i - 1].map((v, axis) => v + fraction * (output[i][axis] - v)));
      const boundaryDistance = Math.min(Math.abs(x - 190000), Math.abs(x - 220000), Math.abs(y - 2600000), Math.abs(y - 2640000));
      assert.ok(boundaryDistance <= .00025, `boundary deviation ${boundaryDistance}`);
    }
  }
  assert.deepEqual(toGeoJsonGeometry([[ring]]), toGeoJsonGeometry([[ring]]));
});

test('面積容差不能掩蓋小島或小洞消失，低精度成品失敗且保留舊檔', () => temporary(dir => {
  const frame = [rect(0, 0, 20, 9.99), rect(0, 10, 20, 10), rect(0, 9.99, 9.99, .01), rect(10, 9.99, 10, .01)];
  for (const [polygons, mutate, label] of [
    [[rect(0, 0, 20, 20), rect(30, 30, .01, .01)], collection => { collection.features[0].geometry.coordinates.pop(); }, '小島'],
    [frame, collection => { collection.features[0].geometry.coordinates.pop(); }, '小洞'],
    [[rect(0, 0, 20, 20), rect(30, 30, .01, .01)], collection => {
      const round = value => Array.isArray(value) ? value.map(round) : Number(value.toFixed(6));
      collection.features[0].geometry.coordinates = round(collection.features[0].geometry.coordinates);
    }, '低精度小島'],
    [frame, collection => {
      const round = value => Array.isArray(value) ? value.map(round) : Number(value.toFixed(6));
      collection.features[0].geometry.coordinates = round(collection.features[0].geometry.coordinates);
    }, '低精度小洞'],
  ]) {
    const { cityData, collection } = fixture(polygons);
    const output = path.join(dir, `${label}.geojson`);
    publishCollection(output, collection, fixtureContext(cityData));
    const previous = fs.readFileSync(output);
    const damaged = JSON.parse(JSON.stringify(collection)); mutate(damaged);
    assert.throws(() => publishCollection(output, damaged, fixtureContext(cityData)), /部件|洞|消失|正面積|有限|無效/, label);
    assert.deepEqual(fs.readFileSync(output), previous, label);
    assert.ok(fs.readdirSync(dir).every(file => file.endsWith('.geojson')));
  }
}));

test('整筆正面積 Feature 遺失仍須回驗來源鍵，不能把它當省略結果發布', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, fixtureContext(cityData));
  const previous = fs.readFileSync(output);
  collection.features = [];
  assert.throws(() => publishCollection(output, collection, fixtureContext(cityData)), /測試里.*1.*(遺失|消失)/);
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
}));

test('CLI 來源 cell 索引非法時結束碼非零且保留上一版可讀成品', () => temporary(dir => {
  const { spawnSync } = require('node:child_process');
  const output = path.join(dir, 'selected.geojson');
  const args = ['scripts/export-neighborhoods.cjs', '--village', '文化里', '--neighborhood', '1', '--output', output];
  const valid = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(valid.status, 0, valid.stderr);
  const previous = fs.readFileSync(output);
  const sourcePath = path.resolve('.build/city-data.json');
  const original = fs.readFileSync(sourcePath);
  const previousFiles = fs.readdirSync(dir, { recursive: true }).sort();
  try {
    const damaged = JSON.parse(original);
    const village = damaged.groups.find(group => group.name === '文化里');
    village.cells[0][0] = village.sites.length + 1;
    fs.writeFileSync(sourcePath, JSON.stringify(damaged));
    const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /文化里.*cell.*索引無效/);
    assert.deepEqual(fs.readFileSync(output), previous);
    assert.equal(JSON.parse(fs.readFileSync(output)).features[0].id, 'douliu/文化里/1');
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), previousFiles);
    const saved = JSON.parse(previous);
    for (const artifact of saved.metadata.metric_artifacts.artifacts) assert.equal(sha(fs.readFileSync(path.resolve(dir, artifact.path))), artifact.sha256);
  } finally { fs.writeFileSync(sourcePath, original); }
}));

test('接近邊界容差的成品繼續細分，判定穩定後才發布', () => temporary(dir => {
  const { toCrs84, fromCrs84 } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
  const { cityData, collection } = fixture();
  collection.features[0].geometry.coordinates = collection.features[0].geometry.coordinates.map(ring => ring.map(point => {
    const metric = fromCrs84(point); return toCrs84([metric[0] + .00095, metric[1]]);
  }));
  const output = path.join(dir, 'near-threshold.geojson');
  const result = publishCollection(output, collection, fixtureContext(cityData));
  assert.ok(result.validation[0].maximum_sampled_boundary_deviation_m < .001);
  assert.equal(JSON.parse(fs.readFileSync(output)).features.length, 1);
}));

test('全市發布依 Unicode 碼點里序與數字鄰序排序 Features 與 manifest', () => temporary(dir => {
  const source = fixture().cityData.groups[0];
  const first = { ...source, name: '\uE000里', neis: [10, 2, 1], sites: [1, 2, 10].map(n => [...base, n, 0]), cells: [0, 1, 2].map(i => [i, source.cells[0][1]]) };
  const second = { ...source, name: '𠀀里' };
  const cityData = { groups: [second, first] };
  const pieces = [[second.name, 1], [first.name, 10], [first.name, 2], [first.name, 1]].map(([village, neighborhood]) => buildFeatureCollection(cityData, { village, neighborhood }, { kind: 'synthetic fixture' }));
  const collection = buildFeatureCollection(cityData, null, { kind: 'synthetic fixture' });
  collection.features = pieces.flatMap(piece => piece.features);
  collection.metadata.manifest = pieces.flatMap(piece => piece.metadata.manifest);
  const output = path.join(dir, 'citywide.geojson');
  publishCollection(output, collection, { cityData, selection: null, sources: { kind: 'synthetic fixture' } });
  const saved = JSON.parse(fs.readFileSync(output));
  const expected = [['\uE000里', 1], ['\uE000里', 2], ['\uE000里', 10], ['𠀀里', 1]];
  assert.deepEqual(saved.features.map(feature => [feature.properties.village, feature.properties.neighborhood]), expected);
  assert.deepEqual(saved.metadata.manifest.map(entry => [entry.village, entry.neighborhood]), expected);
}));

test('發布契約拒絕被改寫的 Feature 身分與標示，保留前版位元組', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const context = { cityData, selection: { village: '測試里', neighborhood: 1 }, sources: { kind: 'synthetic fixture' } };
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, context);
  const previous = fs.readFileSync(output);
  for (const [label, mutate] of [
    ['type', c => { c.features[0].type = 'NotFeature'; }],
    ['id', c => { c.features[0].id = 'unrelated'; }],
    ['boundary_type', c => { c.features[0].properties.boundary_type = 'official'; }],
    ['method', c => { c.features[0].properties.method = 'unrelated'; }],
    ['seed_count', c => { c.features[0].properties.seed_count = 0; }],
  ]) {
    const damaged = structuredClone(collection); mutate(damaged);
    assert.throws(() => publishCollection(output, damaged, context), /Feature|契約/, label);
    assert.deepEqual(fs.readFileSync(output), previous, label);
    assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
  }
}));

test('最終暫存位元組必須核銷可信來源、範圍與完整 metadata 契約', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const sources = { kind: 'synthetic fixture', addresses: { sha256: 'a'.repeat(64) } };
  collection.metadata.sources = sources;
  const context = { cityData, selection: { village: '測試里', neighborhood: 1 }, sources };
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, context);
  const previous = fs.readFileSync(output);
  const readFile = fs.readFileSync;
  for (const [label, mutate] of [
    ['sources', c => { c.metadata.sources.kind = 'forged source'; sources.kind = 'forged source'; }],
    ['source SHA', c => { c.metadata.sources.addresses.sha256 = '0'.repeat(64); }],
    ['scope', c => { c.metadata.scope = { type: 'citywide' }; }],
    ['manifest', c => { c.metadata.manifest = []; }],
    ['omitted', c => { c.metadata.omitted = [{ village: '測試里', neighborhood: 1, seed_count: 0, reason: 'no_seed' }]; }],
    ['counts', c => { c.metadata.counts.feature_count = 0; }],
    ['village counts', c => { c.metadata.villages[0].counts.seed_count = 0; }],
    ['cell stats', c => { c.metadata.manifest[0].cell_stats.positive_area = []; }],
    ['area', c => { c.metadata.areas.coverage_area_m2 = -1; }],
    ['schema', c => { c.metadata.schema_version = 999; }],
    ['method', c => { c.metadata.method = 'other'; }],
    ['radius', c => { c.metadata.radius_m = 0; }],
    ['coordinates', c => { c.metadata.coordinate_operation.axis_order.reverse(); }],
    ['precision', c => { c.metadata.precision_policy.seed_coordinates = 'rounded'; }],
    ['libraries', c => { c.metadata.libraries.jsts = 'unknown'; }],
    ['serialization', c => { c.metadata.serialization.encoding = 'ASCII'; }],
    ['validation', c => { c.metadata.validation_policy.boundary_tolerance_m = 99; }],
  ]) {
    sources.kind = 'synthetic fixture';
    fs.readFileSync = function(filename, ...options) {
      const bytes = readFile.call(this, filename, ...options);
      if (typeof filename === 'string' && filename.endsWith('.tmp')) {
        const damaged = JSON.parse(bytes); mutate(damaged);
        fs.writeFileSync(filename, JSON.stringify(damaged));
        return readFile.call(this, filename, ...options);
      }
      return bytes;
    };
    try {
      assert.throws(() => publishCollection(output, collection, context), /契約/, label);
    } finally { fs.readFileSync = readFile; }
    assert.deepEqual(fs.readFileSync(output), previous, label);
    assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
  }
}));

test('正規化發布須驗證三份實體附檔與政策、引擎及差異摘要的關係', () => temporary(dir => {
  const { buildMetricInventory, writeMetricArtifacts } = require('../scripts/estimated-neighborhoods/metric-inventory.cjs');
  const { cityData, collection: previousCollection } = fixture();
  const context = fixtureContext(cityData);
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, previousCollection, context);
  const previous = fs.readFileSync(output);
  const inventory = buildMetricInventory(cityData, context.selection, context.sources);
  const collection = buildFeatureCollection(cityData, context.selection, context.sources, inventory);
  collection.metadata.metric_artifacts = writeMetricArtifacts(output, inventory);
  const preparedContext = { ...context, inventory };
  const readFile = fs.readFileSync;
  for (const [label, mutate] of [
    ['missing artifacts', c => { delete c.metadata.metric_artifacts; }],
    ['path', c => { c.metadata.metric_artifacts.artifacts[1].path = 'missing.json'; }],
    ['sha', c => { c.metadata.metric_artifacts.artifacts[1].sha256 = '0'.repeat(64); }],
    ['size', c => { c.metadata.metric_artifacts.artifacts[1].bytes = 0; }],
    ['generation', c => { c.metadata.metric_artifacts.generation_id = '0'.repeat(64); }],
    ['policy', c => { c.metadata.normalization_policy.grid_size_m = 1; }],
    ['engine', c => { c.metadata.metric_engine.geos = 'unknown'; }],
    ['difference summary', c => { c.metadata.normalization_differences.registered_keys = 0; }],
    ['missing physical file', c => { fs.unlinkSync(path.resolve(dir, c.metadata.metric_artifacts.artifacts[1].path)); }],
    ['wrong physical bytes', c => { fs.writeFileSync(path.resolve(dir, c.metadata.metric_artifacts.artifacts[1].path), '{}'); }],
  ]) {
    fs.readFileSync = function(filename, ...options) {
      const bytes = readFile.call(this, filename, ...options);
      if (typeof filename === 'string' && filename.endsWith('.tmp') && path.basename(filename).startsWith('.selected.geojson.')) {
        const damaged = JSON.parse(bytes); mutate(damaged);
        fs.writeFileSync(filename, JSON.stringify(damaged));
        return readFile.call(this, filename, ...options);
      }
      return bytes;
    };
    try { assert.throws(() => publishCollection(output, collection, preparedContext), /契約|附檔/, label); }
    finally { fs.readFileSync = readFile; }
    assert.deepEqual(fs.readFileSync(output), previous, label);
    assert.ok(fs.readdirSync(dir, { recursive: true }).every(file => !file.endsWith('.tmp')));
    // Restore only the evidence deliberately damaged by this filesystem-boundary test.
    for (const artifact of collection.metadata.metric_artifacts.artifacts) {
      const filename = path.resolve(dir, artifact.path);
      if (fs.existsSync(filename) && sha(fs.readFileSync(filename)) !== artifact.sha256) fs.unlinkSync(filename);
    }
    writeMetricArtifacts(output, inventory);
  }
  publishCollection(output, collection, preparedContext);
  assert.equal(JSON.parse(fs.readFileSync(output)).features[0].id, 'douliu/測試里/1');
}));

test('修改 collection 不得反向改寫座標操作的可信契約', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const output = path.join(dir, 'selected.geojson');
  const context = fixtureContext(cityData);
  publishCollection(output, collection, context);
  const previous = fs.readFileSync(output);
  const operation = require('../scripts/estimated-neighborhoods/coordinates.cjs').coordinateOperation;
  const oldAxisOrder = [...operation.axis_order];
  try {
    collection.metadata.coordinate_operation.axis_order.reverse();
    assert.throws(() => publishCollection(output, collection, context), /coordinate_operation.*契約/);
    assert.deepEqual(fs.readFileSync(output), previous);
  } finally { operation.axis_order = oldAxisOrder; }
}));

test('官方 CLI 拒絕最終暫存來源 SHA 被竄改，保留主檔及可解析附檔', () => temporary(dir => {
  const { spawnSync } = require('node:child_process');
  const output = path.join(dir, 'selected.geojson');
  const args = ['scripts/export-neighborhoods.cjs', '--village', '文化里', '--neighborhood', '1', '--output', output];
  const valid = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(valid.status, 0, valid.stderr);
  const previous = fs.readFileSync(output);
  const preload = path.join(dir, 'tamper.cjs');
  fs.writeFileSync(preload, [
    "const fs = require('node:fs'), path = require('node:path');",
    'const read = fs.readFileSync;',
    'fs.readFileSync = function(filename, ...options) {',
    '  const bytes = read.call(this, filename, ...options);',
    "  if (typeof filename === 'string' && path.basename(filename).startsWith('.selected.geojson.') && filename.endsWith('.tmp')) {",
    "    const collection = JSON.parse(bytes); collection.metadata.sources.addresses.sha256 = '0'.repeat(64);",
    '    fs.writeFileSync(filename, JSON.stringify(collection));',
    '    return read.call(this, filename, ...options);',
    '  }', '  return bytes;', '};', '',
  ].join('\n'));
  const files = fs.readdirSync(dir, { recursive: true }).sort();
  const failed = spawnSync(process.execPath, ['-r', preload, ...args], { encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /sources.addresses.sha256.*契約/);
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), files);
  for (const artifact of JSON.parse(previous).metadata.metric_artifacts.artifacts) assert.equal(sha(fs.readFileSync(path.resolve(dir, artifact.path))), artifact.sha256);
}));

test('直接修改 prepared collection 的逐里面積不得反向改寫可信 inventory', () => temporary(dir => {
  const { buildMetricInventory, writeMetricArtifacts } = require('../scripts/estimated-neighborhoods/metric-inventory.cjs');
  const { cityData } = fixture();
  const context = fixtureContext(cityData);
  const inventory = buildMetricInventory(cityData, context.selection, context.sources);
  const collection = buildFeatureCollection(cityData, context.selection, context.sources, inventory);
  const output = path.join(dir, 'selected.geojson');
  collection.metadata.metric_artifacts = writeMetricArtifacts(output, inventory);
  const preparedContext = { ...context, inventory };
  publishCollection(output, collection, preparedContext);
  const previous = fs.readFileSync(output);
  collection.metadata.villages[0].areas.coverage_area_m2 += 1;
  collection.metadata.areas.coverage_area_m2 += 1;
  assert.throws(() => publishCollection(output, collection, preparedContext), /metadata.*契約/);
  assert.deepEqual(fs.readFileSync(output), previous);
  assert.equal(inventory.villages.get('測試里').areas.coverage_area_m2, 400);
  const fresh = buildFeatureCollection(cityData, context.selection, context.sources, inventory);
  fresh.metadata.manifest[0].cell_stats.positive_area.push(99);
  assert.deepEqual(inventory.normalized.entries[0].cell_stats.positive_area, [0]);
  assert.deepEqual(inventory.entries.get(JSON.stringify(['測試里', 1])).cellStats.positive_area, [0]);
}));
