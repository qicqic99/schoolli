const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildNeighborhoodGeometry } = require('../scripts/estimated-neighborhoods/geometry.cjs');

function group(ring, polygons) {
  return {
    name: '測試里', neis: [1], ring,
    sites: polygons.map(() => [0, 0, 1, 0]),
    cells: polygons.map((p, i) => [i, p.flatMap(([x, y]) => [x * 100, y * 100])]),
  };
}
function area(polygons) {
  return polygons.reduce((sum, polygon) => sum + polygon.reduce((a, ring, i) => {
    let signed = 0;
    const ox = Math.floor(ring[0][0]), oy = Math.floor(ring[0][1]);
    for (let j = 1; j < ring.length; j++) signed += (ring[j - 1][0] - ox) * (ring[j][1] - oy) - (ring[j][0] - ox) * (ring[j - 1][1] - oy);
    return a + (i ? -1 : 1) * Math.abs(signed / 2);
  }, 0), 0);
}

test('凹形里界將來源 cell 裁成兩個獨立部件', () => {
  const g = group([[0, 0], [6, 0], [6, 6], [4, 6], [4, 2], [2, 2], [2, 6], [0, 6]], [
    [[-1, 3], [7, 3], [7, 5], [-1, 5]],
  ]);
  const result = buildNeighborhoodGeometry(g, 1);
  assert.equal(result.polygons.length, 2);
  assert.equal(area(result.polygons), 8);
  assert.equal(result.seedCount, 1);
});

test('自交 cell 必須定位並停止，不能當成零面積略過', () => {
  const g = group([[-2, -2], [8, -2], [8, 8], [-2, 8]], [
    [[0, 0], [4, 4], [0, 4], [4, 0]],
  ]);
  assert.throws(() => buildNeighborhoodGeometry(g, 1), /測試里.*1.*cell 0.*自交/);
});

test('來源契約拒絕無效索引、遺漏合格種子及非整數偏移，並定位里鄰 cell', () => {
  const make = () => group([[0, 0], [5, 0], [5, 5], [0, 5]], [[[1, 1], [2, 1], [2, 2], [1, 2]]]);
  for (const [mutate, message] of [
    [g => g.cells[0][0] = 2, /cell 2.*索引/],
    [g => g.cells.push(g.cells[0]), /鄰 1.*cell 0.*重複/],
    [g => g.cells = [], /鄰 1.*cell 0.*遺漏/],
    [g => g.cells[0][1][0] = 1.1, /鄰 1.*cell 0.*有限整數/],
    [g => g.cells[0][1].pop(), /鄰 1.*cell 0.*成對/],
    [g => g.sites[0][3] = 1, /鄰 1.*cell 0.*不合格/],
    [g => g.sites[0][2] = 2, /鄰 2.*cell 0.*登記/],
    [g => g.sites[0][0] = Infinity, /鄰 1.*cell 0.*有限/],
    [g => g.ring = [g.ring], /里界.*二維/],
    [g => g.ring = [[0, 0], [1, 1], [2, 2]], /里界.*正面積/],
  ]) {
    const g = make(); mutate(g);
    assert.throws(() => buildNeighborhoodGeometry(g, 1), message);
  }
});

test('逐 cell 區分退化、沿邊及角點純接觸、完全裁空和正面積', () => {
  const g = group([[0, 0], [5, 0], [5, 5], [0, 5]], [
    [[0, 0], [1, 0], [2, 0]],
    [[5, 1], [6, 1], [6, 2], [5, 2]],
    [[5, 5], [6, 5], [6, 6], [5, 6]],
    [[6, 0], [7, 0], [7, 1], [6, 1]],
    [[-1, 1], [1, 1], [1, 2], [-1, 2]],
  ]);
  const result = buildNeighborhoodGeometry(g, 1);
  assert.deepEqual(result.cellStats, { positive_area: [4], degenerate: [0], pure_contact: [1, 2], empty: [3] });
  assert.equal(area(result.polygons), 1);
});

const rect = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
function covers(polygons, point) {
  function inside(ring) {
    let yes = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) yes = !yes;
    }
    return yes;
  }
  return polygons.some(p => inside(p[0]) && !p.slice(1).some(inside));
}

test('聯集保留洞、洞中島；覆蓋洞或開放到外殼時依實際覆蓋消除洞', () => {
  const mask = rect(-1, -1, 12, 12);
  const frame = [rect(0, 0, 10, 2), rect(0, 8, 10, 2), rect(0, 2, 2, 6), rect(8, 2, 2, 6)];
  for (const [cells, expectedArea, parts, holes, probes] of [
    [frame, 64, 1, 1, [[1, 5, true], [5, 5, false]]],
    [[...frame, rect(4, 4, 2, 2)], 68, 2, 1, [[5, 5, true], [3, 5, false]]],
    [[...frame, rect(2, 2, 6, 6)], 100, 1, 0, [[5, 5, true]]],
    [[frame[0], frame[2], frame[3]], 44, 1, 0, [[5, 5, false], [5, 9, false]]],
  ]) {
    const result = buildNeighborhoodGeometry(group(mask, cells), 1).polygons;
    assert.equal(area(result), expectedArea);
    assert.equal(result.length, parts);
    assert.equal(result.reduce((n, p) => n + p.length - 1, 0), holes);
    for (const [x, y, expected] of probes) assert.equal(covers(result, [x, y]), expected);
  }
});

test('共邊合併、角點相接仍分離；極小正面積細片與縫不設門檻', () => {
  const mask = rect(-1, -1, 8, 8);
  const edge = buildNeighborhoodGeometry(group(mask, [rect(0, 0, 1, 1), rect(1, 0, 1, 1)]), 1).polygons;
  assert.equal(edge.length, 1); assert.equal(area(edge), 2);
  const corner = buildNeighborhoodGeometry(group(mask, [rect(0, 0, 1, 1), rect(1, 1, 1, 1)]), 1).polygons;
  assert.equal(corner.length, 2); assert.equal(area(corner), 2);
  const small = buildNeighborhoodGeometry(group(rect(0, .009999999, .01, .01), [rect(0, 0, .01, .01)]), 1).polygons;
  assert.equal(small.length, 1); assert.ok(Math.abs(area(small) - 1e-11) < 1e-18);
  const separated = group(mask, [rect(0, 0, 1, 1), rect(0, 0, 1, 1)]);
  separated.sites[1][0] = 1.0000001;
  const gap = buildNeighborhoodGeometry(separated, 1).polygons;
  assert.equal(gap.length, 2); assert.equal(area(gap), 2); assert.equal(covers(gap, [1.00000005, .5]), false);
});

test('保留種子原精度及異鄰重疊，同號跨里按各自遮罩計算', () => {
  const g = group(rect(200000, 2623000, 100, 100), [rect(0, 0, 1, 1), rect(0, 0, 1, 1)]);
  g.neis = [1, 2];
  g.sites = [[200000.123456, 2623000.123456, 1, 0], [200001.123455, 2623000.123456, 2, 0]];
  const a = buildNeighborhoodGeometry(g, 1).polygons, b = buildNeighborhoodGeometry(g, 2).polygons;
  assert.ok(a[0][0].some(p => p[0] === 200000.123456));
  assert.equal(area(a), 1); assert.equal(area(b), 1);
  assert.equal(covers(a, [200001.1234555, 2623000.5]), true);
  assert.equal(covers(b, [200001.1234555, 2623000.5]), true);
  const other = { ...g, name: '另一里', ring: rect(200000, 2623000, .5, 100) };
  assert.ok(area(buildNeighborhoodGeometry(other, 1).polygons) < .5);
});

test('固定 CRS84 operation 對照獨立 PROJ 控制點，經度在前且數值回轉小於微米', () => {
  const { toCrs84, fromCrs84, coordinateOperation } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
  const reference = require('./fixtures/geojson-proj-reference.json');
  for (const p of reference.control_points) {
    const result = toCrs84(p.epsg3826);
    assert.ok(Math.abs(result[0] - p.crs84[0]) < 1e-10, p.label);
    assert.ok(Math.abs(result[1] - p.crs84[1]) < 1e-10, p.label);
    const back = fromCrs84(result);
    assert.ok(Math.hypot(back[0] - p.epsg3826[0], back[1] - p.epsg3826[1]) < 1e-6, p.label);
  }
  assert.equal(coordinateOperation.accuracy_m, 1);
  assert.equal(coordinateOperation.reference.proj, '9.5.1');
  assert.equal(coordinateOperation.reference.epsg, 'v11.022');
});

test('單鄰 CLI 寫入可重讀的獨立 CRS84 成品，並保留全市正式成品', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-neighborhood-cli-'));
  try {
    const output = path.join(dir, 'selected.geojson');
    const rebuilt = spawnSync(process.execPath, ['scripts/build-data.cjs'], { encoding: 'utf8' });
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    const result = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', '文化里', '--neighborhood', '1', '--output', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const collection = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(collection.type, 'FeatureCollection');
    assert.equal(collection.features.length, 1);
    const f = collection.features[0];
    assert.equal(f.id, 'douliu/文化里/1');
    assert.deepEqual(f.properties, { village: '文化里', neighborhood: 1, boundary_type: '推估鄰界', method: 'bounded_voronoi_50m', seed_count: 5 });
    assert.equal(f.geometry.type, 'Polygon');
    const ring = f.geometry.coordinates[0];
    assert.deepEqual(ring[0], ring.at(-1));
    assert.ok(ring[0][0] > 120 && ring[0][0] < 121 && ring[0][1] > 23 && ring[0][1] < 24);
    assert.equal(collection.crs, undefined);
    assert.deepEqual(collection.metadata.scope, { type: 'single_neighborhood', village: '文化里', neighborhood: 1 });
    assert.equal(collection.metadata.coordinate_operation.accuracy_m, 1);
    assert.match(collection.metadata.sources.city_data.sha256, /^[a-f0-9]{64}$/);
    const baseline = require('./fixtures/wenhua-1-geometry-reference.json');
    const { fromCrs84 } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
    const metric = [f.geometry.coordinates.map(r => r.map(fromCrs84))];
    assert.ok(Math.abs(area(metric) - baseline.reference_area_m2) < .000001);
    assert.equal(covers(metric, baseline.representative_point_3826), true);
    assert.deepEqual(collection.metadata.manifest[0].cell_stats.positive_area, baseline.source_cell_indices);
    assert.equal(metric.length, baseline.reference_components);
    assert.equal(metric[0].length - 1, baseline.reference_holes);
    const protectedResult = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', '文化里', '--neighborhood', '1', '--output', 'dist/douliu-estimated-neighborhoods.geojson'], { encoding: 'utf8' });
    assert.notEqual(protectedResult.status, 0); assert.match(protectedResult.stderr, /全市正式成品/);
    const alias = path.join(dir, 'dist-alias');
    fs.symlinkSync(path.resolve('dist'), alias, 'junction');
    const aliasedResult = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', '文化里', '--neighborhood', '1', '--output', path.join(alias, 'douliu-estimated-neighborhoods.geojson')], { encoding: 'utf8' });
    assert.notEqual(aliasedResult.status, 0); assert.match(aliasedResult.stderr, /全市正式成品/);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('官方 CLI 拒絕自訂 input，避免把任意重建資料誤標為官方快照來源', () => {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--input', '.build/city-data.json', '--village', '文化里', '--neighborhood', '1'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /未知.*--input/);
});

test('CLI 對未知里名、未登記鄰號提供明確訊息，無種子鄰保留省略原因', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-neighborhood-empty-'));
  try {
    for (const [village, n, message] of [['不存在里', '1', /未知里名/], ['文化里', '999', /未登記鄰號/]]) {
      const result = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', village, '--neighborhood', n, '--output', path.join(dir, 'bad.geojson')], { encoding: 'utf8' });
      assert.notEqual(result.status, 0); assert.match(result.stderr, message);
      assert.equal(fs.existsSync(path.join(dir, 'bad.geojson')), false);
    }
    const output = path.join(dir, 'empty.geojson');
    const empty = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', '虎溪里', '--neighborhood', '26', '--output', output], { encoding: 'utf8' });
    assert.equal(empty.status, 0, empty.stderr); assert.match(empty.stdout, /no_seed.*無正面積/);
    const collection = JSON.parse(fs.readFileSync(output));
    assert.deepEqual(collection.features, []);
    assert.equal(collection.metadata.omitted[0].reason, 'no_seed');
    assert.equal(collection.metadata.omitted[0].seed_count, 0);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('有種子卻無正面積的公開建構結果列明省略原因與各 cell 分流', () => {
  const { buildFeatureCollection } = require('../scripts/estimated-neighborhoods/collection.cjs');
  const g = group(rect(204400, 2622900, 10, 10), [rect(0, 0, 1, 1)]);
  g.sites[0] = [204500, 2623000, 1, 0];
  const result = buildFeatureCollection({ groups: [g] }, { village: '測試里', neighborhood: 1 }, { kind: 'synthetic fixture' });
  assert.deepEqual(result.features, []);
  assert.equal(result.metadata.omitted[0].reason, 'no_positive_area_after_clip');
  assert.equal(result.metadata.omitted[0].seed_count, 1);
  assert.deepEqual(result.metadata.omitted[0].cell_stats.empty, [0]);
});

test('允許連續及結尾重複點；輸出多部件及內環保持方向與閉合', () => {
  const { toGeoJsonGeometry } = require('../scripts/estimated-neighborhoods/coordinates.cjs');
  const base = [204500, 2623000];
  const polygons = [rect(0, 0, 10, 2), rect(0, 8, 10, 2), rect(0, 2, 2, 6), rect(8, 2, 2, 6), rect(4, 4, 2, 2)];
  polygons[0].splice(1, 0, polygons[0][0]); polygons[0].push(polygons[0][0], polygons[0][0]);
  const g = group(rect(base[0] - 1, base[1] - 1, 12, 12), polygons);
  g.sites.forEach(s => { s[0] = base[0]; s[1] = base[1]; });
  const result = toGeoJsonGeometry(buildNeighborhoodGeometry(g, 1).polygons);
  assert.equal(result.type, 'MultiPolygon');
  assert.equal(result.coordinates.length, 2);
  assert.equal(result.coordinates.reduce((n, p) => n + p.length - 1, 0), 1);
  for (const polygon of result.coordinates) for (const [i, ring] of polygon.entries()) {
    assert.deepEqual(ring[0], ring.at(-1)); assert.ok(ring.length >= 4);
    const ox = ring[0][0], oy = ring[0][1];
    let signed = 0;
    for (let j = 1; j < ring.length; j++) signed += (ring[j - 1][0] - ox) * (ring[j][1] - oy) - (ring[j][0] - ox) * (ring[j - 1][1] - oy);
    assert.equal(signed > 0, i === 0);
  }
});

test('NFC 後重複里名及含識別碼分隔符的里名不得匯出', () => {
  const { buildFeatureCollection } = require('../scripts/estimated-neighborhoods/collection.cjs');
  const make = () => group(rect(0, 0, 5, 5), [rect(1, 1, 1, 1)]);
  const a = { ...make(), name: 'é里' }, b = { ...make(), name: 'e\u0301里' };
  assert.throws(() => buildFeatureCollection({ groups: [a, b] }, { village: a.name, neighborhood: 1 }, { kind: 'synthetic fixture' }), /NFC.*重複/);
  assert.throws(() => buildFeatureCollection({ groups: [{ ...make(), name: '測/里' }] }, { village: '測/里', neighborhood: 1 }, { kind: 'synthetic fixture' }), /分隔符/);
});
