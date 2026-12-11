const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runBuild } = require('../scripts/build-region.cjs');

test('all twenty Yunlin townships build from pinned offline address and village inputs', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yunlin-county-'));
  try {
    for (let town = 1; town <= 20; town++) {
      const code = `10009${String(town).padStart(2, '0')}0`;
      const region = await runBuild({
        inputPath: `data/regions/${code}/input.json.gz`,
        outputPath: path.join(directory, `${code}.json`),
      });
      assert.equal(region.region.code, code);
      assert.equal(region.region.countyCode, '10009');
      assert.ok(region.stats.records > 0, code);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the complete Yunlin announcement builds every township and preserves the frozen Douliu package', async () => {
  const { createHash } = require('node:crypto');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yunlin-rules-'));
  try {
    const regions = [];
    for (let town = 1; town <= 20; town++) {
      const code = `10009${String(town).padStart(2, '0')}0`;
      const outputPath = path.join(directory, `${code}.json`);
      const reportPath = path.join(directory, `${code}-report.json`);
      const region = await runBuild({ inputPath: `data/regions/${code}/input.json.gz`, outputPath,
        rulesPath: 'data/district-rules/yunlin-115/rules.json', reportPath });
      regions.push({ packagePath: outputPath, inputPath: `data/regions/${code}/input.json.gz` });
      const report = JSON.parse(fs.readFileSync(reportPath));
      assert.deepEqual(report.rules.untranscribedRows, []);
      assert.ok(Object.keys(region.districts).length > 0);
      require('./yunlin-examples.cjs').checkExamples(region);
      if (town === 1) assert.equal(createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex'),
        'd689eb84df08c153d74bc11726ef008b99b60d0b590ac57a3d1a138bb8e78939');
    }
    const outputDir = path.join(directory, 'indexes');
    const report = await require('../scripts/build-site-indexes.cjs').runBuild({ regions, outputDir,
      rulesPaths: ['data/district-rules/yunlin-115/rules.json'] });
    const read = name => JSON.parse(fs.readFileSync(path.join(outputDir, name)));
    const coverage = read('coverage.json');
    assert.equal(coverage.counties.find(c => c.code === '10009').status, 'collected');
    assert.equal(coverage.counties.find(c => c.code === '10009').collectedCount, 20);
    const schools = read('schools.json').schools;
    for (const [schoolCode, level] of [['094634','primary'],['094527','junior'],['094530','junior']])
      assert.ok(schools.find(s => s.code === schoolCode && s.level === level).site, schoolCode);
    assert.equal(schools.find(s => s.code === '094516' && s.level === 'junior').completeness.label, '完整');
    assert.deepEqual(schools.find(s => s.code === '094527' && s.level === 'junior').completeness.reasons, ['有對不到村里的範圍']);
    assert.equal(schools.find(s => s.code === '094308' && s.level === 'junior').completeness.label, '全縣可自由轉入');
    assert.equal(schools.find(s => s.code === '094753').siteStatus.label, '校址未對應');
    assert.equal(schools.find(s => s.code === '094753').site, null);
    assert.equal(schools.find(s => s.code === '091316' && s.level === 'junior').site.addressKeys.length, 2);
    const announcement = read('announcements/yunlin-115-20260119.json');
    assert.equal(announcement.transcription.transcribedRows, 194);
    assert.equal(announcement.transcription.totalRows, 194);
    assert.equal(announcement.transcription.complete, true);
    assert.ok(!announcement.optionalSchools.some(s => s.schoolCode === '094326'));
    assert.ok(announcement.schoolNotes.some(s => s.sourceText.includes('楊厝分班114學年度停辦')));
    assert.ok(announcement.schoolNotes.some(s => s.sourceText.includes('114年8月1日合併')));
    const addresses = read('addresses.json');
    assert.equal(addresses.entries.reduce((n, e) => n + e.records, 0), 288547);
    assert.equal(addresses.excludedAddresses.length, 1);
    assert.equal(addresses.excludedAddresses[0].address, '荷苞厝58之3號');
    assert.equal(report.budgets.regions.length, 20);
    assert.ok(report.budgets.regions.every(r => r.gzipBytes <= 1000000000));
    assert.equal(report.budgets.addressNational.status, 'measured');
    assert.ok(report.budgets.addressNational.estimatedNationalBytes <= 1000000);
    assert.equal(report.budgets.addressNational.gzipBytes,
      require('node:zlib').gzipSync(fs.readFileSync(path.join(outputDir, 'addresses.json')), { level: 9 }).length);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
