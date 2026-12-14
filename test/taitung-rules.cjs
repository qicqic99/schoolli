const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.TAITUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/taitung-115/rules.json'));
const results = new Map(), reports = [];
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, report } = buildDistricts(input, rules);
  reports.push(report);
  const names = new Map(input.villages.map(v => [v.code, v.name]));
  for (const [key, value] of Object.entries(districts)) {
    const [v, n] = key.split('/');
    results.set(input.config.region.name + names.get(v) + n, value);
  }
}

test('臺東115學年度兩表含分校完整核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.regions.length, 16);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 96);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 22);
  assert.equal(rules.entries.filter(e => e.branchName).length, 8);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 358);
  assert.equal(new Set(rules.fragmentInventory.map(f => f.id)).size, 285);
  assert.equal(results.size, 2385);
  for (const r of reports) {
    assert.deepEqual(r.untranscribedRows, []);
    assert.deepEqual(r.unmatchedFragments, []);
  }
  assert.equal(reports.flatMap(r => r.unpairedStatements).length, 7);
  assert.equal(reports.reduce((n,r) => n + r.pendingRecords.primary, 0), 1647);
  assert.equal(reports.reduce((n,r) => n + r.pendingRecords.junior, 0), 1090);
  const [opening] = rules.entries.flatMap(e => e.statements).filter(s => s.role === 'optional');
  assert.deepEqual(opening.schools, ['144693']);
  assert.match(opening.sourceText, /118年7月31日/);
});

function check(key, level, kind, ...codes) {
  const result = results.get(key)?.[level];
  assert.equal(result?.kind, kind, key);
  assert.deepEqual(result.schools, codes, key);
  return result;
}

test('跨鄉、共同學區、例外鄰組、離島和分校', () => {
  check('卑南鄉太平村4', 'primary', 'free', '144617', '144628');
  check('卑南鄉太平村5', 'primary', 'single', '144617');
  check('卑南鄉太平村10', 'primary', 'single', '144628');
  check('臺東市新園里9', 'primary', 'single', '144627');
  check('臺東市富岡里18', 'primary', 'free', '144618', '144625');
  check('臺東市富岡里18', 'junior', 'free', '144503', '144504');
  check('長濱鄉三間村16', 'primary', 'single', '144674');
  check('大武鄉大竹村12', 'primary', 'free', '144637', '144638');
  check('卑南鄉美農村6', 'junior', 'single', '144504');
  check('卑南鄉美農村7', 'junior', 'single', '144507');
  check('延平鄉武陵村1', 'junior', 'free', '144508', '144509', '144519');
  check('綠島鄉公舘村1', 'primary', 'single', '144641');
  check('蘭嶼鄉椰油村1', 'junior', 'single', '144322');
  check('達仁鄉土坂村1', 'junior', 'free', '144513', '144514');
  assert.deepEqual(check('池上鄉振興村1', 'primary', 'single', '144653').branchNames, ['振興分校']);
  check('池上鄉振興村1', 'junior', 'free', '144510', '144511');
});

test('保留重列、原分校、兩表歧異與公告缺漏', () => {
  check('卑南鄉初鹿村1', 'primary', 'pending', '144623', '144624');
  check('卑南鄉美農村1', 'primary', 'pending', '144620', '144624');
  check('太麻里鄉北里村1', 'primary', 'pending', '144629', '144678');
  check('大武鄉大竹村1', 'primary', 'pending', '144638');
  check('東河鄉東河村1', 'junior', 'pending', '144515', '144516', '144517');
  check('太麻里鄉華源村1', 'junior', 'pending', '144506', '144512');
  const f = check('卑南鄉富源村1', 'junior', 'pending', '144503', '144504', '144515');
  assert.equal(f.branches.length, 2);
  assert.match(f.sources[0].sourceText, /國小表第3頁/);
  for (const key of ['臺東市新生里33', '臺東市豐里里19'])
    assert.equal(check(key, 'primary', 'pending').label, '公告未載明');
});

test('跨表證據指向同一村的國小陳述', () => {
  const statements = rules.entries.flatMap(e => e.statements);
  const related = statements.filter(s => s.relatedSource);
  assert.equal(related.length, 7);
  for (const s of related) {
    const other = statements.find(x => x.id === s.relatedSource.statementId);
    assert.equal(other.scope.villageCode, s.scope.villageCode);
    assert.equal(other.filename, '115e-1141029.pdf');
    assert.equal(other.page, s.relatedSource.page);
  }
});
