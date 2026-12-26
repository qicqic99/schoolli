const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { gunzipSync } = require('node:zlib');
const { sha256 } = require('../scripts/region-builder/input.cjs');
const { applyCampusReviews } = require('../scripts/site-indexes/campuses.cjs');
const {
  createExtentMatcher, extentDistance, interiorPoint, locateByExtent,
} = require('../scripts/site-indexes/extents.cjs');
const { campusFixture } = require('./fixtures/campus-review.cjs');
const python = process.env.DOULIU_GEOJSON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

const square = (x, y, size = 100) => [[[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]]];
const extent = (name, rings = square(0, 0), id = name) => ({ id: '121-' + id, name, surveyed: '202601', rings });
const files = [{ zone: 121, dataset: 'https://example.invalid/extents', date: '2026-11-10', filename: 'extents.zip', sha256: 'b'.repeat(64) }];
const administration = {
  counties: [{ code: '99000', name: '合成市' }, { code: '98000', name: '合成縣' }],
  regions: [
    { code: '99000010', countyCode: '99000', name: '東區' }, { code: '99000020', countyCode: '99000', name: '西區' },
    { code: '98000010', countyCode: '98000', name: '甲鄉' },
  ],
};
function names(extents, school, { regionOf = () => '99000010', reviews = [], branch = '' } = {}) {
  const target = { code: '990001', level: 'primary', countyCode: '99000', regionCode: '99000010', regionName: '東區', ...school };
  const match = createExtentMatcher({
    snapshot: { extents: extents.map((item, index) => typeof item === 'string' ? extent(item, square(index * 1000, 0), index) : item) },
    administration, schools: [target], regionOf, reviews,
  });
  return match(target, branch).extents.map(item => item.name);
}

test('directory names match the official campus of the same type', () => {
  for (const [name, level, expected] of [
    ['市立光明國小', 'primary', ['合成市東區光明國民小學']],
    ['市立光明國中', 'junior', ['合成市立光明國民中學']],
    ['市立光明高中附設國中', 'junior', ['合成市立光明高級中學']],
    ['國立光明高中附設國中', 'junior', ['國立光明高級中學']],
    ['市立光明高工附設國中', 'junior', ['合成市立光明高級工業職業學校']],
    ['財團法人光明女中附設國中', 'junior', ['光明學校財團法人合成市光明女子高級中學']],
    ['市立光明國(中)小', 'primary', ['合成市立光明國民中小學']],
  ]) {
    const others = ['合成市東區光明國民小學', '合成市立光明國民中學', '合成市立光明高級中學', '國立光明高級中學', '合成市立光明高級工業職業學校'];
    const only = expected[0].includes('女子') ? expected : [...others, ...expected.filter(item => !others.includes(item))];
    assert.deepEqual(names(only, { name, level }), expected, name);
  }
});

test('split campuses, rare characters and evening-school labels stay with their school', () => {
  assert.deepEqual(names(['合成市東區光明國民小學', '合成市立光明國民小學1'], { name: '市立光明國小' }),
    ['合成市東區光明國民小學', '合成市立光明國民小學1']);
  assert.deepEqual(names(['合成市東區[那]拔國民小學'], { name: '市立那拔國小' }), ['合成市東區[那]拔國民小學']);
  assert.deepEqual(names(['合成市東區光明國民小學補校'], { name: '市立光明國小' }), ['合成市東區光明國民小學補校']);
});

test('a same-named school in another town or county is never used', () => {
  assert.deepEqual(names(['合成市西區光明國民小學'], { name: '市立光明國小' }), []);
  assert.deepEqual(names(['合成縣甲鄉光明國民小學'], { name: '市立光明國小' }), []);
  // Two schools without a town in their names cannot be told apart from outside.
  assert.deepEqual(names(['合成市立光明國民中學', '合成市私立光明國民中學'], { name: '光明國中', level: 'junior' },
    { regionOf: () => '99000020' }), []);
});

test('a branch uses only its own polygon and the main school never uses a branch', () => {
  const extents = ['合成市東區光明國民小學海濱分校'];
  assert.deepEqual(names(extents, { name: '市立光明國小' }), []);
  assert.deepEqual(names(extents, { name: '市立光明國小' }, { branch: '海濱分校' }), extents);
  assert.deepEqual(names(extents, { name: '市立光明國小' }, { branch: '山腳分校' }), []);
});

test('reviewed names override the rules and stale reviews stop the build', () => {
  const review = { schoolCode: '990001', level: 'primary', directoryName: '市立新光國小', extent: '合成市東區光明國民小學', reason: '改名' };
  assert.deepEqual(names(['合成市東區光明國民小學'], { name: '市立新光國小' }, { reviews: [review] }), ['合成市東區光明國民小學']);
  assert.deepEqual(names(['合成市東區光明國民小學'], { name: '市立光明國小' },
    { reviews: [{ ...review, directoryName: '市立光明國小', extent: null }] }), []);
  for (const change of [{ directoryName: '市立舊名國小' }, { extent: '合成市東區不存在國民小學' }, { reason: '' }, { schoolCode: '000000' }])
    assert.throws(() => names(['合成市東區光明國民小學'], { name: '市立新光國小' }, { reviews: [{ ...review, ...change }] }),
      /invalid, stale or duplicate school extent review/);
  assert.throws(() => names(['合成市東區光明國民小學'], { name: '市立新光國小' }, { reviews: [review, review] }), /duplicate/);
});

test('the located point is inside concave campuses and outside their holes', () => {
  const lShape = extent('L', [[[0, 0], [0, 300], [40, 300], [40, 40], [300, 40], [300, 0], [0, 0]]]);
  const ring = extent('O', [...square(0, 0, 200), [[50, 50], [150, 50], [150, 150], [50, 150], [50, 50]]]);
  for (const campus of [lShape, ring]) assert.equal(extentDistance(interiorPoint(campus), campus), 0);
  assert.ok(extentDistance([100, 100], ring) > 49);
});

test('a doorplate at the campus is kept and a missing or distant one is replaced', () => {
  const extents = [extent('合成市東區光明國民小學1', square(0, 0, 100), 1), extent('合成市東區光明國民小學', square(150, 0, 200), 2)];
  const inside = locateByExtent({ x: 50, y: 50 }, { extents }, files);
  assert.equal(inside.site, null);
  assert.deepEqual(inside.extent, { name: '合成市東區光明國民小學', surveyed: '202601', doorplateMeters: 0 });
  assert.equal(locateByExtent({ x: 50, y: -50 }, { extents }, files).site, null);
  const distant = locateByExtent({ x: 50, y: -51 }, { extents, note: '說明' }, files);
  assert.deepEqual(distant.site, { x: 250, y: 100 });
  assert.equal(distant.extent.doorplateMeters, 51);
  assert.equal(distant.extent.note, '說明');
  const missing = locateByExtent(null, { extents }, files);
  assert.deepEqual(missing.site, { x: 250, y: 100 });
  assert.equal('doorplateMeters' in missing.extent, false);
  assert.equal(missing.source.url, files[0].dataset);
  assert.equal(locateByExtent({ x: 0, y: 0 }, { extents: [] }, files), null);
});

test('campuses combine doorplates, polygons and unresolved branches without inventing registrations', () => {
  const f = campusFixture();
  const fixtureAdministration = {
    counties: [{ code: '99000', name: '合成縣' }], regions: [{ code: '99000010', countyCode: '99000', name: '甲區' }],
  };
  const snapshot = { sources: { files }, extents: [
    extent('合成縣甲區合成國民小學', square(250500, 2600500), 1),
    extent('合成縣甲區合成國民小學東分校', square(250000, 2600000), 2),
  ] };
  const audit = applyCampusReviews(f.registry, f.packages, f.reviews, f.baseline,
    { snapshot, administration: fixtureAdministration, reviews: [] });
  const [main, east, west] = f.registry.schools[0].campuses;
  assert.deepEqual(main.site, { x: 250550, y: 2600550 });
  assert.deepEqual([main.pointType, main.reviewStatus, main.siteStatus.status], ['extent', 'extent', 'resolved']);
  assert.match(main.reason, /改用校園範圍位置/);
  assert.deepEqual(f.registry.schools[0].site, main.site);
  assert.deepEqual(main.containingVillages.map(village => village.name), ['合成里']);
  assert.deepEqual([east.pointType, east.reviewStatus, east.extent.doorplateMeters], ['address', 'verified', 0]);
  assert.deepEqual([west.site, west.reviewStatus, west.extent], [null, 'pending', undefined]);
  // The audit still names the doorplate that was replaced.
  assert.deepEqual(audit.rows[0].expected.addressKeys, f.reviews[0].expected.addressKeys);
  assert.deepEqual(audit.rows[0].registrationDistances, []);
});

// Builds a one-polygon shapefile archive so the extraction CLI runs without official downloads.
function withArchive(check) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'school-extents-'));
  try {
    fs.writeFileSync(path.join(directory, 'make.py'), `
import struct, sys, zipfile
folder, zone, epsg = sys.argv[1:]
fields = [('OBJECTID','N',9),('ID','N',10),('BLOCKTYPE','N',4),('BLOCKNAME','C',60),('YYYYMM','C',8),('EPSGCode','C',10)]
row = b' ' + b''.join(value.encode().ljust(width) for value, (_, _, width) in zip(['7','7','1','合成市東區光明國民小學','202601',epsg], fields))
header = 33+32*len(fields)
dbf = bytearray(struct.pack('<4sIHH20x', b'\\x03\\x01\\x01\\x01', 1, header, len(row)))
for name, kind, width in fields: dbf += name.encode().ljust(11, b'\\0')+kind.encode()+bytes(4)+bytes([width])+bytes(15)
dbf += b'\\r'+row
points = [(250000,2600000),(250000,2600100),(250100,2600100),(250100,2600000),(250000,2600000)]
body = struct.pack('<i4d2ii', 5, 250000, 2600000, 250100, 2600100, 1, 5, 0)+b''.join(struct.pack('<2d', *p) for p in points)
shp = bytes(100)+struct.pack('>ii', 1, len(body)//2)+body
with zipfile.ZipFile(f'{folder}/{zone}.zip', 'w') as archive:
    archive.writestr('a.dbf', bytes(dbf)); archive.writestr('a.shp', shp)
    archive.writestr('a.prj', f'PROJCS["TWD97",PARAMETER["Central_Meridian",{zone}.0]]')
`);
    const sources = [[121, 'EPSG:3826'], [119, 'EPSG:3827']].map(([zone, epsg]) => {
      const made = spawnSync(python, ['-I', path.join(directory, 'make.py'), directory, String(zone), epsg], { encoding: 'utf8' });
      assert.equal(made.status, 0, made.stderr);
      return { zone, filename: zone + '.zip', cacheDirectory: '.', url: 'https://example.invalid/' + zone,
        sha256: sha256(fs.readFileSync(path.join(directory, zone + '.zip'))) };
    });
    fs.writeFileSync(path.join(directory, 'sources.json'), JSON.stringify({ files: sources }));
    const output = path.join(directory, 'snapshot.json.gz');
    const run = (...extra) => spawnSync(python, ['-I', 'scripts/extract-school-extents.py', '--sources',
      path.join(directory, 'sources.json'), '--cache-dir', directory, '--output', output, ...extra], { encoding: 'utf8' });
    check({ directory, output, run });
  } finally { fs.rmSync(directory, { recursive: true }); }
}

test('the extent extraction CLI uses one projection for both zones and rejects changed inputs or output', () => withArchive(({ directory, output, run }) => {
  let result = run(); assert.equal(result.status, 0, result.stderr);
  const snapshot = JSON.parse(gunzipSync(fs.readFileSync(output)));
  assert.deepEqual(snapshot.extents.map(item => [item.id, item.name, item.surveyed]),
    [['121-7', '合成市東區光明國民小學', '202601'], ['119-7', '合成市東區光明國民小學', '202601']]);
  assert.deepEqual(snapshot.extents[0].rings[0][0], [250000, 2600000]);
  // The same easting in zone 119 lies about two degrees of longitude further west.
  assert.ok(Math.abs(snapshot.extents[1].rings[0][0][0] - 45900) < 1000, String(snapshot.extents[1].rings[0][0][0]));
  result = run('--check'); assert.equal(result.status, 0, result.stderr);
  fs.writeFileSync(output, require('node:zlib').gzipSync('{}'));
  result = run('--check'); assert.notEqual(result.status, 0); assert.match(result.stderr, /snapshot differs/);
  fs.appendFileSync(path.join(directory, '119.zip'), 'changed');
  result = run(); assert.notEqual(result.status, 0); assert.match(result.stderr, /SHA-256 mismatch/);
}));
