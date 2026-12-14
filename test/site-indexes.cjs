const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runBuild: buildRegion } = require('../scripts/build-region.cjs');
const { sha256 } = require('../scripts/region-builder/input.cjs');
const baseline = require('./fixtures/douliu-region-package.json');
let prepared;
async function setup(t) {
  if (!prepared)
    prepared = (async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-package-'));
      const file = path.join(dir, '10009010.json');
      await buildRegion({
        inputPath: 'data/regions/10009010/input.json.gz',
        rulesPath: 'data/district-rules/yunlin-115/rules.json',
        outputPath: file,
      });
      return { dir, file };
    })();
  const { file } = await prepared;
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-indexes-'));
  t.after(() => fs.rmSync(outputDir, { recursive: true, force: true }));
  return {
    outputDir,
    regions: [
      { packagePath: file, inputPath: 'data/regions/10009010/input.json.gz' },
    ],
    rulesPaths: ['data/district-rules/yunlin-115/rules.json'],
  };
}
after(async () => {
  if (prepared)
    fs.rmSync((await prepared).dir, { recursive: true, force: true });
});
function read(dir, name) {
  return JSON.parse(fs.readFileSync(path.join(dir, name)));
}
test('coverage derives the collected region and county status from packages and pins package identity', async (t) => {
  const options = await setup(t);
  const { runBuild } = require('../scripts/build-site-indexes.cjs');
  await runBuild(options);
  const coverage = read(options.outputDir, 'coverage.json');
  assert.equal(coverage.counties.length, 22);
  assert.equal(coverage.regions.length, 368);
  assert.equal(
    coverage.counties.find((c) => c.code === '10009').status,
    'partial',
  );
  assert.equal(
    coverage.regions.find((r) => r.code === '10009010').status,
    'collected',
  );
  assert.equal(
    coverage.regions.filter((r) => r.status === 'collected').length,
    1,
  );
  assert.equal(
    coverage.regions.find((r) => r.code === '10009010').package.sha256,
    'd689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939',
  );
  assert.deepEqual(coverage.counties.find((c) => c.name === '金門縣').reasons, [
    '座標為 TM2 119 分帶，尚未支援',
    '學區公告不以鄰劃分',
  ]);
  assert.deepEqual(coverage.counties.find((c) => c.name === '連江縣').reasons, [
    '門牌資料未公開',
    '查無學區公告',
  ]);
  for (const name of ['基隆市', '宜蘭縣'])
    assert.deepEqual(coverage.counties.find((c) => c.name === name).reasons, [
      '門牌資料未公開',
    ]);
  assert.deepEqual(coverage.counties.find((c) => c.name === '澎湖縣').reasons, [
    '座標為 TM2 119 分帶，尚未支援',
  ]);
  assert.deepEqual(coverage.counties.find((c) => c.name === '苗栗縣').reasons, [
    '學區只有線上查詢',
  ]);
});
test('announcement summaries preserve transcription progress, optional schools and tagged school notes', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild(options);
  const summary = read(
    options.outputDir,
    'announcements/yunlin-115-20260119.json',
  );
  assert.equal(summary.transcription.transcribedRows, 194);
  assert.equal(summary.transcription.totalRows, 194);
  assert.equal(summary.transcription.complete, true);
  assert.ok(
    summary.optionalSchools.some((s) => s.sourceText.includes('自由轉入')),
  );
  assert.ok(
    summary.optionalSchools.every(
      (s) => s.schoolCode && s.level && s.rowId && s.page && s.sourceText,
    ),
  );
  assert.ok(summary.schoolNotes.some((s) => s.tags.includes('實驗教育')));
  assert.ok(
    summary.schoolNotes.every((s) => s.sourceText && s.schoolCode && s.rowId),
  );
});
test('address and village search indexes preserve source-record counts and national uncollected places', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild(options);
  const addresses = read(options.outputDir, 'addresses.json').entries;
  assert.equal(addresses.filter((a) => a.kind === 'street').length, 384);
  assert.equal(addresses.filter((a) => a.kind === 'locality').length, 9);
  assert.equal(
    addresses
      .filter((a) => a.kind === 'locality')
      .reduce((n, a) => n + a.records, 0),
    1173,
  );
  assert.equal(
    addresses.reduce((n, a) => n + a.records, 0),
    56579,
  );
  assert.equal(addresses.find((a) => a.name === '保竹').regionCode, '10009010');
  const villages = read(options.outputDir, 'villages.json').villages;
  assert.equal(villages.length, 7780);
  assert.equal(villages.filter((v) => v.collected).length, 40);
  assert.ok(
    villages.some(
      (v) => v.name === '田心村' && v.regionCode === '10009070' && !v.collected,
    ),
  );
});
test('national school registry resolves school sites independently from completeness', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild(options);
  const schools = read(options.outputDir, 'schools.json').schools;
  assert.equal(schools.length, 3579);
  const legacy = require('../data/schools.json').schools;
  assert.equal(
    legacy.filter(
      (s) =>
        schools.find((x) => x.code === s.code && x.level === s.level).site !==
        null,
    ).length,
    16,
  );
  const yunlin = schools.find(
    (s) => s.code === '094516' && s.level === 'junior',
  );
  assert.equal(yunlin.regionCode, '10009010');
  assert.ok(yunlin.site.addressKey);
  assert.deepEqual(yunlin.completeness, {
    status: 'incomplete',
    label: '不完整',
    reasons: ['只列已收錄地區'],
  });
  const donghe = schools.find(
    (s) => s.code === '094527' && s.level === 'junior',
  );
  assert.equal(donghe.site, null);
  assert.deepEqual(donghe.completeness.reasons, [
    '只列已收錄地區',
    '有對不到村里的範圍',
  ]);
  assert.equal(
    schools.find((s) => s.code === '094308' && s.level === 'junior')
      .completeness.label,
    '全縣可自由轉入',
  );
  assert.equal(
    schools.find((s) => s.code === '091308' && s.level === 'junior')
      .completeness.label,
    '學區尚未收錄',
  );
  const gongcheng = schools.find((s) => s.code === '094610');
  assert.ok(gongcheng.address.includes('鎮北里'));
  assert.equal(gongcheng.campuses[0].reviewStatus, 'verified');
  assert.equal(gongcheng.site.villageName, '公誠里');
  assert.equal(gongcheng.site.address, '北平路95號');
});
test('公誠國小在無逐校覆核時暫隱村里相衝的門牌', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    campusReviews: [],
  });
  const school = read(options.outputDir, 'schools.json').schools.find(
    (s) => s.code === '094610',
  );
  assert.equal(school.site, null);
  assert.equal(school.siteStatus.candidates[0].villageName, '公誠里');
});
test('county school district indexes preserve full decisions and pending source-record counts', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild(options);
  const index = read(options.outputDir, 'school-districts/10009.json');
  const zhenxi = index.schools.find(
    (s) => s.code === '094601' && s.level === 'primary',
  );
  const row = zhenxi.rows.find(
    (r) => r.villageName === '社口里' && r.neighborhood === 12,
  );
  assert.deepEqual(row.records, { total: 129, belonging: 0, pending: 129 });
  assert.equal(row.result.kind, 'pending');
  assert.ok(
    row.result.branches.some((b) => b.condition.text.includes('永昌東街')),
  );
  const pkg = JSON.parse(fs.readFileSync(options.regions[0].packagePath));
  assert.deepEqual(row.result, pkg.districts[row.villageCode + '/12'].primary);
  assert.ok(row.positions > 0);
  assert.equal(typeof row.painted, 'boolean');
  const donghe = index.schools.find(
    (s) => s.code === '094527' && s.level === 'junior',
  );
  assert.deepEqual(
    donghe.unmappedLocalities.map((s) => s.scope.locality).sort(),
    ['圳頭坑', '石仔坑'],
  );
  assert.ok(
    donghe.unmappedLocalities.every((s) => s.rowId && s.page && s.sourceText),
  );
  assert.equal(
    fs.existsSync(path.join(options.outputDir, 'school-districts/63000.json')),
    true,
  );
});
test('duplicate region codes are rejected with the code before any output is replaced', async (t) => {
  const options = await setup(t),
    marker = path.join(options.outputDir, 'coverage.json');
  fs.writeFileSync(marker, 'previous coverage');
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [...options.regions, ...options.regions],
    }),
    /duplicate region.*10009010/i,
  );
  assert.equal(fs.readFileSync(marker, 'utf8'), 'previous coverage');
});
test('incompatible package format is rejected with region and file context', async (t) => {
  const options = await setup(t);
  const p = JSON.parse(fs.readFileSync(options.regions[0].packagePath));
  p.formatVersion = 999;
  const file = path.join(options.outputDir, 'incompatible.json');
  fs.writeFileSync(file, JSON.stringify(p));
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [{ ...options.regions[0], packagePath: file }],
    }),
    /10009010.*incompatible.json.*formatVersion.*999/,
  );
});
test('adding region B updates school site and completeness without changing A or frozen Douliu bytes', async (t) => {
  const options = await setup(t),
    fixtureDir = path.join(options.outputDir, 'fixture');
  const f = await require('./site-indexes/fixtures.cjs').prepare(fixtureDir);
  const douliuBefore = fs.readFileSync(options.regions[0].packagePath),
    aBefore = fs.readFileSync(f.regions[0].packagePath);
  assert.equal(sha256(douliuBefore), baseline.sha256);
  const settings = {
    ...options,
    schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256,
    rulesPaths: [...options.rulesPaths, f.rulesPath],
    allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json',
  };
  const { runBuild } = require('../scripts/build-site-indexes.cjs');
  await runBuild({ ...settings, regions: [...options.regions, f.regions[0]] });
  let school = read(options.outputDir, 'schools.json').schools.find(
    (s) => s.code === '990003',
  );
  assert.equal(school.site, null);
  assert.deepEqual(school.completeness, {
    status: 'incomplete',
    label: '不完整',
    reasons: ['只列已收錄地區'],
  });
  await runBuild({ ...settings, regions: [...options.regions, ...f.regions] });
  school = read(options.outputDir, 'schools.json').schools.find(
    (s) => s.code === '990003',
  );
  assert.ok(school.site.addressKey);
  assert.deepEqual(school.completeness, {
    status: 'complete',
    label: '完整',
    reasons: [],
  });
  assert.deepEqual(
    fs.readFileSync(options.regions[0].packagePath),
    douliuBefore,
  );
  assert.deepEqual(fs.readFileSync(f.regions[0].packagePath), aBefore);
  const county = read(options.outputDir, 'school-districts/99000.json');
  const row = county.schools
    .find((s) => s.code === '990001')
    .rows.find((r) => r.regionCode === '99000020');
  assert.deepEqual(row.records, { total: 4, belonging: 2, pending: 1 });
  assert.equal(row.positions, 2);
  assert.equal(row.result.kind, 'byAddress');
  assert.ok(row.result.branches.some((b) => b.result.kind === 'pending'));
  assert.equal(
    read(options.outputDir, 'coverage.json').counties.find(
      (c) => c.code === '99000',
    ).status,
    'collected',
  );
});
test('cross-county references are unconfirmed while unrelated school levels remain complete', async (t) => {
  const options = await setup(t),
    fixtureDir = path.join(options.outputDir, 'fixture');
  const { prepare, writeJson } = require('./site-indexes/fixtures.cjs');
  const f = await prepare(fixtureDir, (f) => {
    Object.assign(f.schools[0], {
      countyCode: '99001',
      regionCode: '99001010',
      address: '外縣丙太平路1號',
    });
    for (const s of f.rules.entries[0].statements)
      s.crossCounty = { sourceText: '跨外縣學區' };
  });
  const extra = structuredClone(
    require('./fixtures/administration-extra.json'),
  );
  extra.counties.push({
    code: '99001',
    name: '外縣',
    geometry: extra.counties[0].geometry,
  });
  extra.regions.push({
    code: '99001010',
    countyCode: '99001',
    name: '丙',
    geometry: extra.regions[0].geometry,
  });
  const administrationExtraPath = writeJson(
    path.join(fixtureDir, 'extra.json'),
    extra,
  );
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    regions: f.regions,
    rulesPaths: [f.rulesPath],
    schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256,
    allowSynthetic: true,
    administrationExtraPath,
  });
  const schools = read(options.outputDir, 'schools.json').schools;
  assert.equal(
    schools.find((s) => s.code === '990001').completeness.label,
    '未確認',
  );
  assert.equal(
    schools.find((s) => s.code === '990003').completeness.label,
    '完整',
  );
  assert.equal(schools.find((s) => s.code === '990001').site, null);
  assert.equal(
    read(options.outputDir, 'school-districts/99001.json').schools.find(
      (s) => s.code === '990001',
    ).rows.length,
    5,
  );
});
test('regions built from two school-year announcements report unconfirmed school completeness', async (t) => {
  const options = await setup(t),
    { prepare } = require('./site-indexes/fixtures.cjs');
  const a = await prepare(path.join(options.outputDir, 'year115'));
  const b = await prepare(path.join(options.outputDir, 'year116'), (f) =>
    Object.assign(f.rules.announcement, {
      id: 'synthetic-116',
      academicYear: 116,
      sha256: 'b'.repeat(64),
    }),
  );
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    regions: [a.regions[0], b.regions[1]],
    rulesPaths: [a.rulesPath, b.rulesPath],
    schoolDirectoryPath: a.schoolDirectoryPath,
    schoolDirectorySha256: a.schoolDirectorySha256,
    allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json',
  });
  const schools = read(options.outputDir, 'schools.json').schools;
  assert.equal(
    schools.find((s) => s.code === '990003').completeness.label,
    '未確認',
  );
  assert.equal(
    read(options.outputDir, 'coverage.json').regions.find(
      (r) => r.code === '99000020',
    ).announcements[0].academicYear,
    116,
  );
});
test('formal builds reject a synthetic package even without a snapshot supplement', async (t) => {
  const options = await setup(t),
    p = JSON.parse(fs.readFileSync(options.regions[0].packagePath));
  p.region.code = '99000010';
  const file = path.join(options.outputDir, 'synthetic.json');
  fs.writeFileSync(file, JSON.stringify(p));
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [{ ...options.regions[0], packagePath: file }],
    }),
    /99000010.*synthetic.*test/i,
  );
});
test('branch campuses retain the parent school identity and branch names in registry and district results', async (t) => {
  const options = await setup(t),
    f = await require('./site-indexes/fixtures.cjs').prepare(
      path.join(options.outputDir, 'fixture'),
      (f) => {
        f.rules.entries[0].branchName = '乙分校';
      },
    );
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    regions: f.regions,
    rulesPaths: [f.rulesPath],
    schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256,
    allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json',
  });
  const schools = read(options.outputDir, 'schools.json').schools.filter(
    (s) => s.code === '990001',
  );
  assert.equal(schools.length, 1);
  assert.deepEqual(schools[0].branchNames, ['乙分校']);
  const row = read(
    options.outputDir,
    'school-districts/99000.json',
  ).schools.find((s) => s.code === '990001').rows[0];
  assert.deepEqual(row.result.branchNames, ['乙分校']);
});
test('site-index CLI discovers existing packages and writes reproducible assets in different output directories', async (t) => {
  const options = await setup(t),
    { spawnSync } = require('node:child_process');
  const reports = [],
    directories = ['one', 'two'].map((name) =>
      path.join(options.outputDir, name),
    );
  for (const output of directories) {
    const run = spawnSync(
      process.execPath,
      [
        'scripts/build-site-indexes.cjs',
        '--regions-dir',
        path.dirname(options.regions[0].packagePath),
        '--output-dir',
        output,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 0, run.stderr);
    reports.push(JSON.parse(run.stdout));
    assert.equal(
      read(output, 'coverage.json').regions.filter(
        (r) => r.status === 'collected',
      ).length,
      1,
    );
  }
  assert.deepEqual(reports[0], reports[1]);
  for (const asset of reports[0].assets)
    assert.deepEqual(
      fs.readFileSync(path.join(directories[0], asset.path)),
      fs.readFileSync(path.join(directories[1], asset.path)),
    );
  const overview = reports[0].assets
    .filter((a) =>
      [
        'coverage.json',
        'boundaries/counties.json',
        'boundaries/regions.json',
      ].includes(a.path),
    )
    .reduce((n, a) => n + a.gzipBytes, 0);
  assert.ok(overview < 400000);
});
test('a package with changed content and a stale generation is rejected', async (t) => {
  const options = await setup(t),
    p = JSON.parse(fs.readFileSync(options.regions[0].packagePath));
  p.stats.positions++;
  const file = path.join(options.outputDir, 'stale.json');
  fs.writeFileSync(file, JSON.stringify(p));
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [{ ...options.regions[0], packagePath: file }],
    }),
    /10009010.*generation/,
  );
});
test('address search cannot use a normalized input that differs from the package records', async (t) => {
  const options = await setup(t),
    { loadInput } = require('../scripts/region-builder/input.cjs');
  const input = loadInput(options.regions[0].inputPath);
  input.addresses[0].street = '錯誤路';
  const inputPath = require('./site-indexes/fixtures.cjs').writeSnapshot(
    path.join(options.outputDir, 'changed-input'),
    input,
  );
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [{ ...options.regions[0], inputPath }],
    }),
    /10009010.*input.*address/i,
  );
});
test('unresolved school sites disclose missing or ambiguous candidates without blocking districts', async (t) => {
  const options = await setup(t),
    { prepare } = require('./site-indexes/fixtures.cjs');
  for (const scenario of ['missing', 'ambiguous']) {
    const f = await prepare(path.join(options.outputDir, scenario), (f) => {
      if (scenario === 'missing') f.schools[0].address = '合成縣甲查無路99號';
      else
        f.a.addresses.push({
          ...f.a.addresses[0],
          sourceRow: 6,
          village: '村里A',
          x: '300110',
        });
    });
    await require('../scripts/build-site-indexes.cjs').runBuild({
      ...options, regions: f.regions, rulesPaths: [f.rulesPath],
      schoolDirectoryPath: f.schoolDirectoryPath, schoolDirectorySha256: f.schoolDirectorySha256,
      allowSynthetic: true, administrationExtraPath: 'test/fixtures/administration-extra.json',
    });
    const school = read(options.outputDir, 'schools.json').schools.find(s => s.code === '990001' && s.level === 'primary');
    assert.equal(school.site, null);
    assert.equal(school.siteStatus.label, '校址未對應');
    assert.equal(school.siteStatus.reason, scenario === 'missing' ? '找不到相符門牌' : '門牌對應多個位置');
    assert.equal(school.siteStatus.candidates.length, scenario === 'missing' ? 0 : 2);
  }
});
test('budget report measures actual assets and defers national scaling until all Yunlin regions exist', async (t) => {
  const options = await setup(t),
    report = await require('../scripts/build-site-indexes.cjs').runBuild(
      options,
    );
  assert.equal(report.budgets.addressNational.status, 'requires-full-yunlin');
  assert.equal(report.budgets.addressNational.collectedRegions, 1);
  assert.equal(report.budgets.addressNational.requiredRegions, 20);
  assert.equal(report.budgets.addressNational.estimatedNationalBytes, null);
  assert.deepEqual(report.budgets.addressNational.ratio, {
    national: 35224,
    yunlin: 1981,
    sourceSha256:
      '508a4b45608cc6adb85d0d104aa06b0326fefdd1ce80595558eec9f0b33397a2',
  });
  assert.equal(report.budgets.regions[0].gzipBytes, 2983581);
  assert.equal(report.budgets.regions[0].limitBytes, 1000000000);
  assert.ok(report.budgets.overviewAssets.gzipBytes < 400000);
  assert.equal(report.budgets.overviewAssets.fullPageVerified, false);
});
test('packages cannot silently disappear from coverage when their administrative region is missing', async (t) => {
  const options = await setup(t),
    { loadInput } = require('../scripts/region-builder/input.cjs');
  const admin = loadInput('data/administration/input.json.gz');
  admin.regions = admin.regions.filter((r) => r.code !== '10009010');
  admin.villages = admin.villages.filter((v) => v.regionCode !== '10009010');
  const administrationPath =
    require('./site-indexes/fixtures.cjs').writeSnapshot(
      path.join(options.outputDir, 'administration'),
      admin,
    );
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      administrationPath,
    }),
    /10009010.*administrative region/i,
  );
});
test('geometry-only packages are not accepted as collected school districts', async (t) => {
  const options = await setup(t),
    file = path.join(options.outputDir, 'geometry-only.json');
  await buildRegion({
    inputPath: options.regions[0].inputPath,
    outputPath: file,
  });
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      regions: [{ ...options.regions[0], packagePath: file }],
    }),
    /10009010.*districts.*rules/i,
  );
});
test('announcement versions for a shared school code are separated by school level', async (t) => {
  const options = await setup(t),
    { prepare, writeJson } = require('./site-indexes/fixtures.cjs');
  const a = await prepare(path.join(options.outputDir, 'old'));
  const b = await prepare(path.join(options.outputDir, 'new'), (f) => {
    Object.assign(f.rules.announcement, {
      id: 'synthetic-116',
      academicYear: 116,
      sha256: 'b'.repeat(64),
    });
    f.schools.push({ ...f.schools[0], level: 'junior' });
    f.rules.entries = f.rules.entries.filter((e) => e.schoolCode !== '990001');
    const p = f.rules.entries.find((e) => e.level === 'primary');
    p.statements = ['99000010', '99000020'].map((regionCode, i) => ({
      id: 'new-primary-' + i,
      scope: { kind: 'region', regionCode },
      schools: ['990002'],
      role: 'primary',
      sourceText: '新版國小學區',
      page: 1,
      label: '乙校',
    }));
    const j = f.rules.entries.find((e) => e.level === 'junior');
    j.schoolCode = '990001';
    for (const s of j.statements) s.schools = ['990001'];
  });
  const directory = JSON.parse(fs.readFileSync(a.schoolDirectoryPath));
  directory.schools.push({ ...a.fixture.schools[0], level: 'junior' });
  const schoolDirectoryPath = writeJson(
    path.join(options.outputDir, 'shared-levels.json'),
    directory,
  );
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    regions: [a.regions[0], b.regions[1]],
    rulesPaths: [a.rulesPath, b.rulesPath],
    schoolDirectoryPath,
    schoolDirectorySha256: sha256(fs.readFileSync(schoolDirectoryPath)),
    allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json',
  });
  const school = read(options.outputDir, 'schools.json').schools.find(
    (s) => s.code === '990001' && s.level === 'primary',
  );
  assert.equal(school.completeness.label, '完整');
});
test('the test-only administration supplement cannot introduce official codes or duplicate regions', async (t) => {
  const options = await setup(t),
    extra = structuredClone(require('./fixtures/administration-extra.json'));
  extra.regions[0].code = '10009010';
  const file = require('./site-indexes/fixtures.cjs').writeJson(
    path.join(options.outputDir, 'extra.json'),
    extra,
  );
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      allowSynthetic: true,
      administrationExtraPath: file,
    }),
    /supplement.*10009010.*99/i,
  );
  extra.regions[0].code = '99000020';
  fs.writeFileSync(file, JSON.stringify(extra));
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      allowSynthetic: true,
      administrationExtraPath: file,
    }),
    /duplicate.*99000020/i,
  );
});
test('changed local announcement rules cannot be paired with an older region package', async (t) => {
  const options = await setup(t),
    file = path.join(options.outputDir, 'changed-rules.json'),
    original = options.rulesPaths[0];
  const rules = JSON.parse(fs.readFileSync(original));
  for (const key of ['rowInventory', 'fragmentInventory', 'schoolDirectory'])
    rules[key].file = path.resolve(path.dirname(original), rules[key].file);
  rules.entries[0].statements[0].label = '變更後學區文字';
  fs.writeFileSync(file, JSON.stringify(rules));
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      rulesPaths: [file],
    }),
    /10009010.*rules.*package/i,
  );
});

test('unnamed administrative shapes remain in boundary assets and exceptions, not searchable villages', async (t) => {
  const options = await setup(t);
  await require('../scripts/build-site-indexes.cjs').runBuild(options);
  const villages = read(options.outputDir, 'villages.json').villages;
  const exceptions = read(options.outputDir, 'administration-exceptions.json');
  assert.equal(villages.length, 7780);
  assert.ok(villages.every((v) => v.name && !('geometry' in v)));
  assert.equal(exceptions.villages.length, 206);
  assert.deepEqual(exceptions.counts, {
    sourceRecords: 7986,
    searchableVillages: 7780,
    unnamedVillages: 206,
  });
  assert.equal(villages.length + exceptions.villages.length, 7986);
  assert.ok(
    exceptions.villages.every(
      (v) => v.reason === '來源無村里名稱' && v.countyName && v.regionName,
    ),
  );
  const boundaries = read(
    options.outputDir,
    'boundaries/villages.json',
  ).villages;
  assert.equal(boundaries.length, 7986);
  assert.ok(
    exceptions.villages.every((v) =>
      boundaries.some(
        (b) => b.code === v.code && b.geometry.coordinates.length,
      ),
    ),
  );
});
test('duplicate announcement identities cannot overwrite a summary asset', async (t) => {
  const options = await setup(t);
  await assert.rejects(
    require('../scripts/build-site-indexes.cjs').runBuild({
      ...options,
      rulesPaths: [...options.rulesPaths, ...options.rulesPaths],
    }),
    /duplicate announcement.*yunlin-115-20260119/,
  );
});
test('cross-county ownership remains a reference when a pending statement names no candidate school', async (t) => {
  const options = await setup(t);
  const { prepare, writeJson } = require('./site-indexes/fixtures.cjs');
  const f = await prepare(
    path.join(options.outputDir, 'empty-candidates'),
    (f) => {
      Object.assign(f.schools[0], {
        countyCode: '99001',
        regionCode: '99001010',
        address: '外縣丙太平路1號',
      });
      for (const s of f.rules.entries[0].statements) {
        s.schools = [];
        s.crossCounty = { sourceText: '跨外縣；公告未列共用學校' };
        s.condition = { kind: 'unknown', text: '公告未列共用學校' };
        delete s.necessaryCondition;
      }
    },
  );
  const extra = structuredClone(
    require('./fixtures/administration-extra.json'),
  );
  extra.counties.push({
    code: '99001',
    name: '外縣',
    geometry: extra.counties[0].geometry,
  });
  extra.regions.push({
    code: '99001010',
    countyCode: '99001',
    name: '丙',
    geometry: extra.regions[0].geometry,
  });
  await require('../scripts/build-site-indexes.cjs').runBuild({
    ...options,
    regions: f.regions,
    rulesPaths: [f.rulesPath],
    schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256,
    allowSynthetic: true,
    administrationExtraPath: writeJson(
      path.join(options.outputDir, 'extra-empty.json'),
      extra,
    ),
  });
  const school = read(options.outputDir, 'schools.json').schools.find(
    (s) => s.code === '990001',
  );
  assert.equal(school.completeness.label, '未確認');
});

test('school sites normalize both sides, accept a street character in village names, and merge same-position keys', async (t) => {
  const options = await setup(t);
  const { prepare } = require('./site-indexes/fixtures.cjs');
  const f = await prepare(path.join(options.outputDir, 'site-spelling'), f => {
    f.schools[0].address = '合成縣甲新街里臺興路1號';
    f.a.villages[0].name = '新街里';
    f.a.config.aliases[0].to = '新街里';
    for (const row of f.a.addresses) if (row.village === '村里A') row.village = '新街里';
    f.a.addresses[0].street = '台興路';
    f.a.addresses.push({ ...f.a.addresses[0], village: '新街里', neighborhood: '2', sourceRow: 100 });
  });
  await require('../scripts/build-site-indexes.cjs').runBuild({ ...options, regions: f.regions,
    rulesPaths: [f.rulesPath], schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256, allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json' });
  const school = read(options.outputDir, 'schools.json').schools.find(s => s.code === '990001');
  assert.equal(school.siteStatus.status, 'resolved');
  assert.equal(school.site.positionKey, '300100_2700100');
  assert.equal(school.site.addressKeys.length, 2);
});

test('multiple school positions are narrowed only by the directory village', async (t) => {
  const options = await setup(t);
  const { prepare } = require('./site-indexes/fixtures.cjs');
  const f = await prepare(path.join(options.outputDir, 'site-village'), f => {
    f.schools[0].address = '合成縣甲甲村太平路1號';
    f.a.villages[0].name = '甲村'; f.a.config.aliases[0].to = '甲村';
    for (const a of f.a.addresses) if (a.village === '村里A') a.village = '甲村';
    f.a.villages.push({ ...structuredClone(f.a.villages[0]), code: '99000010002', name: '乙村' });
    f.a.addresses.push({ ...f.a.addresses[0], village: '乙村', x: '300110', sourceRow: 100 });
  });
  await require('../scripts/build-site-indexes.cjs').runBuild({ ...options, regions: f.regions,
    rulesPaths: [f.rulesPath], schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256, allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json' });
  const school = read(options.outputDir, 'schools.json').schools.find(s => s.code === '990001');
  assert.equal(school.siteStatus.status, 'resolved');
  assert.equal(school.site.positionKey, '300100_2700100');
});

test('excluded source addresses remain discoverable without increasing collected address counts', async (t) => {
  const options = await setup(t);
  const { prepare } = require('./site-indexes/fixtures.cjs');
  const f = await prepare(path.join(options.outputDir, 'source-excluded'), f => {
    const fields = { ...f.a.addresses[0], neighborhood: '0', street: '排除路', number: '58之3號' };
    delete fields.sourceRow;
    f.a.addresses.push({ ...fields, sourceRow: 100 });
    f.a.config.sourceExclusions = [{ sourceSha256: f.a.sources.addresses.sha256,
      sourceRow: 100, fields, reason: '來源鄰別為 0，未收錄', expectedCount: 1 }];
  });
  await require('../scripts/build-site-indexes.cjs').runBuild({ ...options, regions: f.regions,
    rulesPaths: [f.rulesPath], schoolDirectoryPath: f.schoolDirectoryPath,
    schoolDirectorySha256: f.schoolDirectorySha256, allowSynthetic: true,
    administrationExtraPath: 'test/fixtures/administration-extra.json' });
  const search = read(options.outputDir, 'addresses.json');
  assert.equal(search.entries.find(e => e.name === '排除路').records, 0);
  assert.equal(search.entries.find(e => e.name === '排除路').excludedRecords, 1);
  assert.equal(search.excludedAddresses[0].address, '排除路58之3號');
  assert.equal(search.excludedAddresses[0].reason, '來源鄰別為 0，未收錄');
});

test('reviewed school address mappings preserve directory text and verify expected matches', async (t) => {
  const options = await setup(t);
  const { prepare } = require('./site-indexes/fixtures.cjs');
  for (const expectedCount of [1, 2]) {
    const f = await prepare(path.join(options.outputDir, 'site-map-' + expectedCount), f => {
      f.schools[0].address = '合成縣甲太平街1號';
      f.a.config.schoolAddressMappings = [{ schoolCode: '990001', level: 'primary',
        directoryAddress: f.schools[0].address, address: '太平路1號', reason: '來源寫法經核對', expectedCount }];
    });
    const build = () => require('../scripts/build-site-indexes.cjs').runBuild({ ...options, regions: f.regions,
      rulesPaths: [f.rulesPath], schoolDirectoryPath: f.schoolDirectoryPath,
      schoolDirectorySha256: f.schoolDirectorySha256, allowSynthetic: true,
      administrationExtraPath: 'test/fixtures/administration-extra.json' });
    if (expectedCount === 2) { await assert.rejects(build(), /schoolAddressMappings.*expected 2.*actual 1/); continue; }
    await build();
    const school = read(options.outputDir, 'schools.json').schools.find(s => s.code === '990001');
    assert.equal(school.address, '合成縣甲太平街1號');
    assert.equal(school.site.positionKey, '300100_2700100');
    assert.equal(school.siteStatus.addressMapping.reason, '來源寫法經核對');
  }
});

test('僑和 address match rejects the unique wrong village and binds reviewed address, version and rows', () => {
  const { buildSchools } = require('../scripts/site-indexes/schools.cjs');
  const { loadInput } = require('../scripts/region-builder/input.cjs');
  const input = loadInput('data/regions/10009090/input.json.gz');
  const region = input.config.region;
  const mapping = input.config.schoolAddressMappings.find(m => m.schoolCode === '094641');
  input.config.schoolAddressMappings = [];
  const administration = { counties: [{ code: region.countyCode, name: region.countyName }], regions: [region] };
  const school = { code: '094641', level: 'primary', countyCode: region.countyCode, directorySource: 'e1_new.csv', name: '僑和國小', address: mapping.directoryAddress };
  const data = { region, villages: {}, positions: {}, districts: {}, unmappedLocalities: [] };
  for (const row of input.addresses.filter(r => [192529, 186872].includes(r.sourceRow))) {
    const village = input.villages.find(v => v.name === row.village);
    const position = row.x + '_' + row.y;
    const key = position + '~' + village.code + '~' + row.neighborhood;
    data.villages[village.code] = village;
    data.positions[position] = { registrations: { [key]: { addresses: { [key + '~' + row.locality + '1號']: 1 } } } };
  }
  const directory = { schools: [school], sources: { directories: [{ id: school.directorySource, sha256: mapping.directorySha256 }] } };
  const resolve = () => buildSchools(directory, administration, [], [{ data, input }]).schools[0];
  assert.equal(resolve().site, null);
  assert.equal(resolve().siteStatus.reason, '名錄與門牌村里不符，位置待確認');
  school.address = '雲林縣莿桐鄉興桐村第十五鄰新莊1號';
  assert.equal(resolve().siteStatus.reason, '名錄與門牌鄰別不符，位置待確認');
  school.address = '雲林縣莿桐鄉新莊1號';
  assert.equal(resolve().site.neighborhood, 16);
  school.address = mapping.directoryAddress;
  input.config.schoolAddressMappings.push(mapping);
  assert.equal(resolve().site.addressKey, mapping.expectedAddressKeys[0]);
  school.address = mapping.directoryAddress = '雲林縣莿桐鄉舊村新莊1號';
  assert.equal(resolve().site.positionKey, '198317_2628983.34');
  for (const [key, stale] of [['expectedAddressKeys', ['wrong']], ['sourceRows', [186872]], ['sourceSha256', 'wrong']]) {
    const original = mapping[key];
    mapping[key] = stale;
    assert.throws(resolve, /stale source or address keys/);
    mapping[key] = original;
  }
});

test('address index files a lane-only record under its lane and reports records without any name', () => {
  const { buildAddressSearch } = require('../scripts/site-indexes/addresses.cjs');
  const row = fields => ({ street: '', locality: '', lane: '', alley: '', number: '', ...fields });
  const index = buildAddressSearch([{
    data: { region: { code: '99000010', countyCode: '99000' } },
    input: { addresses: [
      row({ street: '中山路', number: '1號' }),
      row({ lane: '崙尾巷', number: '臨133之29號' }),
      row({ number: '63號' }),
      row({}),
    ] },
  }]);
  assert.deepEqual(index.entries.map(e => [e.kind, e.name, e.records]), [['locality', '崙尾巷', 1], ['street', '中山路', 1]]);
  assert.deepEqual(index.unnamed, [{ regionCode: '99000010', countyCode: '99000', records: 2 }]);
});
