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
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('發布入口固定鍵序、環起點與方向，兩次完整成品位元組相同', () => temporary(dir => {
  const { cityData, collection } = fixture([rect(0, 0, 20, 2), rect(0, 18, 20, 2), rect(0, 2, 2, 16), rect(18, 2, 2, 16), rect(8, 8, 2, 2)]);
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, { cityData });
  const first = fs.readFileSync(output);
  const shuffled = JSON.parse(JSON.stringify(collection));
  shuffled.metadata.sources = { z: 2, a: 1 };
  collection.metadata.sources = { a: 1, z: 2 };
  publishCollection(output, collection, { cityData });
  const expected = fs.readFileSync(output);
  shuffled.features[0].geometry.coordinates.reverse();
  shuffled.features[0].geometry.coordinates = shuffled.features[0].geometry.coordinates.map(polygon => polygon.map(input => {
    const ring = input.slice(0, -1).reverse();
    ring.push(ring.shift()); ring.push(ring[0]);
    return ring;
  }));
  publishCollection(output, shuffled, { cityData });
  assert.equal(sha(fs.readFileSync(output)), sha(expected));
  const saved = JSON.parse(first);
  assert.equal(saved.metadata.libraries.jsts, '2.12.1');
  assert.equal(saved.metadata.serialization.encoding, 'UTF-8');
  assert.deepEqual(fs.readdirSync(dir), ['selected.geojson']);
}));

test('讀回最終成品無效時停止、清理暫存並保留前版原位元組', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, { cityData });
  const previous = fs.readFileSync(output);
  const invalid = JSON.parse(JSON.stringify(collection));
  const ring = invalid.features[0].geometry.coordinates[0];
  [ring[1], ring[2]] = [ring[2], ring[1]];
  assert.throws(() => publishCollection(output, invalid, { cityData }), /測試里.*1.*(無效|自交)/);
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, ['-e', "require('./scripts/export-neighborhoods.cjs').writeCollection(process.argv[1], JSON.parse(process.argv[2]), {cityData: JSON.parse(process.argv[3])})", output, JSON.stringify(invalid), JSON.stringify(cityData)], { encoding: 'utf8' });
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
    publishCollection(output, collection, { cityData });
    const previous = fs.readFileSync(output);
    const damaged = JSON.parse(JSON.stringify(collection)); mutate(damaged);
    assert.throws(() => publishCollection(output, damaged, { cityData }), /部件|洞|消失|正面積|有限|無效/, label);
    assert.deepEqual(fs.readFileSync(output), previous, label);
    assert.ok(fs.readdirSync(dir).every(file => file.endsWith('.geojson')));
  }
}));

test('整筆正面積 Feature 遺失仍須回驗來源鍵，不能把它當省略結果發布', () => temporary(dir => {
  const { cityData, collection } = fixture();
  const output = path.join(dir, 'selected.geojson');
  publishCollection(output, collection, { cityData });
  const previous = fs.readFileSync(output);
  collection.features = [];
  assert.throws(() => publishCollection(output, collection, { cityData }), /測試里.*1.*(遺失|消失)/);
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
  const result = publishCollection(output, collection, { cityData });
  assert.ok(result.validation[0].maximum_sampled_boundary_deviation_m < .001);
  assert.equal(JSON.parse(fs.readFileSync(output)).features.length, 1);
}));

test('全市發布依 Unicode 碼點里序與數字鄰序排序 Features 與 manifest', () => temporary(dir => {
  const source = fixture().cityData.groups[0];
  const first = { ...source, name: '\uE000里', neis: [10, 2, 1], sites: [1, 2, 10].map(n => [...base, n, 0]), cells: [0, 1, 2].map(i => [i, source.cells[0][1]]) };
  const second = { ...source, name: '𠀀里' };
  const cityData = { groups: [second, first] };
  const pieces = [[second.name, 1], [first.name, 10], [first.name, 2], [first.name, 1]].map(([village, neighborhood]) => buildFeatureCollection(cityData, { village, neighborhood }, { kind: 'synthetic fixture' }));
  const collection = { ...pieces[0], features: pieces.flatMap(piece => piece.features), metadata: { ...pieces[0].metadata, scope: { type: 'citywide' }, manifest: pieces.flatMap(piece => piece.metadata.manifest) } };
  const output = path.join(dir, 'citywide.geojson');
  publishCollection(output, collection, { cityData });
  const saved = JSON.parse(fs.readFileSync(output));
  const expected = [['\uE000里', 1], ['\uE000里', 2], ['\uE000里', 10], ['𠀀里', 1]];
  assert.deepEqual(saved.features.map(feature => [feature.properties.village, feature.properties.neighborhood]), expected);
  assert.deepEqual(saved.metadata.manifest.map(entry => [entry.village, entry.neighborhood]), expected);
}));
