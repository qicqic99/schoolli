const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.PENGHU_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/penghu-current/rules.json'));
const reports = [];
const byVillage = new Map();
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, report } = buildDistricts(input, rules);
  reports.push(report);
  for (const v of input.villages) byVillage.set(v.name, n => districts[v.code + '/' + n]);
}
const get = (v, n = 1) => byVillage.get(v)(n);
const primary = (v, n) => get(v, n).primary.schools;

test('全縣表未標年度，馬公另有 115 函；六區兩級皆有規則及核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2025-02-06');
  assert.equal(rules.announcement.academicYearUnlabelled, true);
  assert.equal(rules.announcement.attachments.find(a => a.academicYear === 115).originalDate, '2025-12-23');
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 36);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 13);
  assert.equal(rules.fragmentInventory.length, 180);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 311);
  assert.equal(byVillage.size, 96);
  assert.deepEqual(reports.map(r => [r.pendingRecords.primary, r.pendingRecords.junior]),
    [[206, 2331], [0, 0], [130, 130], [0, 0], [279, 279], [0, 0]]);
  for (const report of reports)
    for (const field of ['untranscribedRows', 'unmatchedFragments', 'unpairedStatements', 'unmappedLocalities', 'rulesWithoutAddresses'])
      assert.deepEqual(report[field], []);
});

test('馬公鄰組、自由學區與六路條件只影響指定學級', () => {
  assert.deepEqual(primary('光復里', 4), ['164602']);
  assert.deepEqual(primary('光復里', 5), ['164601']);
  assert.deepEqual(primary('光復里', 29), ['164602']);
  assert.deepEqual(primary('中興里', 11), ['164601']);
  assert.deepEqual(primary('中興里', 12), ['164602']);
  assert.deepEqual(primary('東文里', 10), ['164645']);
  assert.deepEqual(primary('東文里', 15), ['164605', '164645']);
  assert.deepEqual(primary('東文里', 16), ['164604', '164645']);
  assert.deepEqual(primary('西文里', 24), ['164603', '164645']);
  assert.deepEqual(primary('西文里', 21), ['164605', '164645']);
  assert.deepEqual(primary('案山里', 14), ['164604', '164645']);
  assert.deepEqual(primary('前寮里'), ['164604', '164605']);
  assert.deepEqual(get('東文里', 15).junior.schools, ['164501']);
  for (const village of ['陽明里', '光復里']) {
    const result = get(village).junior;
    assert.equal(result.kind, 'pending');
    assert.deepEqual(result.schools, ['164501', '164513']);
    assert.match(result.conditionLabel, /治平路以北/);
  }
  assert.deepEqual(get('井垵里').primary.schools, ['164609', '164610']);
  assert.equal(get('井垵里').primary.kind, 'pending');
  assert.deepEqual(primary('[嵵]裡里'), ['164610']);
});

test('離島分班與停辦附註、共同學區名額、實驗教育及無指定學校的自由學區', () => {
  assert.deepEqual(get('虎井里').primary.branchNames, ['虎井分班']);
  assert.deepEqual(get('虎井里').junior.branchNames, ['虎井分部']);
  for (const v of ['沙港村', '花嶼村']) assert.equal(get(v).junior.schools.length, 12);
  assert.ok(rules.entries.find(e => e.schoolCode === '164504').notes.some(n => n.sourceText.includes('115學年停辦')));
  assert.equal(rules.entries.filter(e => e.notes.some(n => n.groupSchools)).length, 49);
  assert.deepEqual(rules.entries.flatMap(e => e.statements).filter(s => s.role === 'optional').map(s => s.schools), [['164630']]);
  assert.equal(primary('竹灣村').length, 5);
  assert.deepEqual(primary('東湖村'), ['164644']);
  for (const v of ['桶盤里', '員貝村', '大倉村', '東坪村', '西坪村', '東吉村']) {
    for (const result of [get(v).primary, get(v).junior]) {
      assert.equal(result.kind, 'pending');
      assert.deepEqual(result.schools, []);
      assert.match(result.sources[0].sourceText, /自由學區/);
    }
  }
});
