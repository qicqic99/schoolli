const test = require('node:test');
const assert = require('node:assert/strict');
const needsData = require('./needs-data.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');

test('官方合併單位含邊界、洞、同址跨鄰與門牌筆數', async () => {
  const { indexOfficial, applyOfficial } = require('../scripts/region-builder/official.cjs');
  const code = '99000010001';
  const unit = { villageCode: code, numbers: [1, 2, 4], label: [1,1], sourceRows: [1],
    geometry: { type: 'Polygon', coordinates: [
      [[0,0],[5,0],[5,5],[0,5],[0,0]], [[2,2],[3,2],[3,3],[2,3],[2,2]],
    ] } };
  const snapshot = { formatVersion: 1, countyCode: '99000', coordinateReferenceSystem: 'EPSG:3826',
    source: { agency: '甲局', date: '2026-09-21' }, units: [unit], overlaps: [] };
  const index = await indexOfficial(snapshot);
  const point = (xy, ns) => ({ registrations: Object.fromEntries(ns.map(n =>
    [xy+'~'+code+'~'+n, { flags: 2, addresses: { a: 3 }, cell: [] }])) });
  const data = { region: { code: '99000010' }, sources: {}, stats: {}, audit: {},
    villages: { [code]: { code, neighborhoods: [1,2,3].map(number => ({ number })) } },
    positions: { '0_1': point('0_1',[1,2,3]), '2.5_2.5': point('2.5_2.5',[1]) } };
  applyOfficial(data, index);
  assert.equal(data.audit.mismatch.positions, 1);
  assert.equal(data.audit.mismatch.records, 3);
  assert.equal(data.audit.uncovered.positions, 1);
  assert.equal(data.positions['0_1'].registrations['0_1~'+code+'~3'].flags, 82);
  assert.deepEqual(data.audit.noOfficial, [code+'/3']);
  assert.deepEqual(data.audit.noAddresses, [code+'/4']);
  assert.equal(data.villages[code].neighborhoods[2].painted, false);
  await assert.rejects(indexOfficial({ ...snapshot, units: [unit,unit] }), /重複/);
});

test('臺北全市官方圖沿用實驗的逐筆對照及聯集面積', needsData, () => {
  const s = loadInput('data/official-neighborhoods/63000/input.json.gz');
  assert.equal(s.crosswalk.length, 456);
  assert.equal(s.crosswalk.reduce((n,r) => n+r.checkedRecords,0), s.counts.records);
  assert.equal(s.exceptions.repeatedOfficialKey.length, 80);
  assert.equal(s.exceptions.combinedNeighborhoodRow.length, 19);
  assert.ok(Math.abs(s.overlaps.reduce((n,o) => n+o.area,0)-6.664015)<0.000001);
  assert.deepEqual(s.units.find(u => u.villageCode==='63000030029' && u.numbers.includes(10)).numbers,[10,11,12,13]);
});

test('臺北區域建置使用同一還原目錄的官方鄰界快照', needsData, async t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { runBuild } = require('../scripts/build-region.cjs');
  const { officialSnapshot } = require('../scripts/region-builder/official.cjs');
  const { writeSnapshot } = require('./site-indexes/fixtures.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'schoolli-official-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const snapshotRelative = 'official-neighborhoods/63000/input.json.gz';
  const official = loadInput(path.join('data', snapshotRelative));
  const regionSource = 'data/regions/63000010';
  const input = loadInput(path.join(regionSource, 'input.json.gz'));
  assert.equal(officialSnapshot(input).source.date, official.source.date);

  const data = path.join(root, 'custom', 'data');
  const inputPath = path.join(data, 'regions/63000010/input.json.gz');
  fs.mkdirSync(path.dirname(inputPath), { recursive: true });
  for (const name of ['input.json.gz', 'input-manifest.json'])
    fs.copyFileSync(path.join(regionSource, name), path.join(path.dirname(inputPath), name));
  const outputPath = path.join(root, 'region.json');

  await assert.rejects(runBuild({ inputPath, outputPath }), error =>
    error.cause?.code === 'ENOENT' && error.message.includes(path.join(data, snapshotRelative)));
  assert.equal(fs.existsSync(outputPath), false);

  const incompatible = path.join(root, 'incompatible', 'data');
  const incompatibleInputPath = path.join(incompatible, 'regions/63000010/input.json.gz');
  writeSnapshot(path.dirname(path.join(incompatible, snapshotRelative)), {
    ...official, villageSha256: '0'.repeat(64),
  });
  assert.throws(() => officialSnapshot(input, incompatibleInputPath), /官方鄰界對照里界版本不符/);

  official.source.date = '2025-01-01';
  writeSnapshot(path.dirname(path.join(data, snapshotRelative)), official);
  const region = await runBuild({ inputPath, outputPath });
  assert.equal(region.neighborhoodSource, 'official');
  assert.equal(region.sources.neighborhoods.date, '2025-01-01');
  assert.notEqual(officialSnapshot(input).source.date, '2025-01-01');
});
