const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const baseline = require('./fixtures/douliu-legacy-build.json');
const { legacyView } = require('./region-builder/legacy-view.cjs');

test('the frozen pre-change Douliu build contains the full legacy geometry and registrations', () => {
  const result = spawnSync(process.execPath, ['scripts/build-data.cjs'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const city = JSON.parse(fs.readFileSync('.build/city-data.json'));
  assert.deepEqual(city.stats, baseline.stats);
  assert.deepEqual(legacyView(city), baseline.villages);
});

test('the public region CLI builds the Douliu normalized snapshot offline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-build-'));
  try {
    const result = spawnSync(process.execPath, ['scripts/build-region.cjs', '--input', 'data/regions/10009010/input.json.gz', '--output', path.join(dir, 'region.json')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const region = JSON.parse(fs.readFileSync(path.join(dir, 'region.json')));
    assert.equal(region.region.code, '10009010');
    assert.equal(region.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(region.neighborhoodSource, 'estimated');
    assert.equal(region.stats.records, 56579);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('the decoded Douliu package equals every legacy geometry, registration, link, cell and statistic', async () => {
  const { runBuild } = require('../scripts/build-region.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-equivalence-'));
  try {
    const r = await runBuild({ inputPath: 'data/regions/10009010/input.json.gz', outputPath: path.join(dir, 'region.json') });
    const positions = r.positions;
    r.registrations = {};
    r.addresses = {};
    const coordinates = {};
    for (const [positionKey, p] of Object.entries(positions)) {
      coordinates[positionKey] = positionKey.split('_').map(Number);
      for (const [key, s] of Object.entries(p.registrations)) {
        const [, village, neighborhood] = key.split('~');
        r.registrations[key] = { ...s, position: positionKey, village, neighborhood: Number(neighborhood) };
        for (const [addressKey, recordCount] of Object.entries(s.addresses)) r.addresses[addressKey] = { registration: key, text: addressKey.slice(key.length+1), recordCount };
      }
    }
    const byRegistration = new Map();
    for (const a of Object.values(r.addresses)) {
      if (!byRegistration.has(a.registration)) byRegistration.set(a.registration, []);
      byRegistration.get(a.registration).push(...Array(a.recordCount).fill(a.text));
    }
    const groups = Object.values(r.villages).map(v => {
      const keys = Object.keys(r.registrations).filter(k => r.registrations[k].village === v.code);
      const index = new Map(keys.map((k, i) => [k, i]));
      const sites = keys.map(k => {
        const s = r.registrations[k];
        const addresses = byRegistration.get(k);
        return [...coordinates[s.position], s.neighborhood, s.flags, addresses, s.nearest === null ? null : index.get(s.nearest)];
      });
      return { name: v.name, ring: v.geometry.coordinates[0], sites, cells: keys.filter(k => r.registrations[k].cell).map(k => [index.get(k), r.registrations[k].cell]), edges: v.edges, labels: v.labels, neis: v.neighborhoods.map(n => n.number), box: v.box };
    });
    assert.deepEqual(legacyView({ groups }), baseline.villages);
    assert.deepEqual(Object.fromEntries(Object.keys(baseline.stats).map(k => [k, r.stats[k]])), baseline.stats);
    assert.equal(Object.keys(r.positions).length, 45797);
    assert.equal(Object.keys(r.registrations).length, 45850);
    assert.equal(Object.keys(r.addresses).length, 56572);
    assert.equal(Object.values(r.addresses).filter(a => a.recordCount > 1).length, 7);
    assert.equal(r.villages[Object.keys(r.villages).find(k => r.villages[k].name === '文化里')].neighborhoods.reduce((n, x) => n+x.records, 0), 1269);
    assert.ok(require('node:zlib').gzipSync(fs.readFileSync(path.join(dir, 'region.json')), { level: 9 }).length <= 3000000);
  } finally { fs.rmSync(dir, { recursive: true }); }
});
