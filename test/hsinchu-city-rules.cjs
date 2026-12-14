const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const data = process.env.HSINCHU_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(data, 'district-rules/hsinchu-city-115/rules.json'));
const units = {};
const reports = {};
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(data, 'regions', code, 'input.json.gz')));
  const { districts, report } = buildDistricts(input, rules);
  reports[code] = report;
  const names = new Map(input.villages.map(v => [v.code, v.name]));
  for (const [key, result] of Object.entries(districts)) {
    const [village, n] = key.split('/');
    units[names.get(village) + '/' + n] = result;
  }
}

test('國小 31 列與國中 15 列全部核銷，公告跨區共同學區有對列', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2025-12-31');
  assert.deepEqual(rules.announcement.regions, ['10018010', '10018020', '10018030']);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 31);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 15);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 460);
  assert.equal(new Set(rules.fragmentInventory.map(f => f.id)).size, 461);
  for (const [code, report] of Object.entries(reports)) {
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.unpairedStatements, []);
    assert.deepEqual(report.pendingRecords, code === '10018020'
      ? { primary: 1253, junior: 205 } : { primary: 0, junior: 0 });
  }
});

test('跨區共同學區、分段調整及國中簡稱均保留正確校集合', () => {
  assert.deepEqual(units['東香里/2'].primary.schools, ['183618', '183625']);
  assert.deepEqual(units['東香里/10'].primary.schools, ['183619', '183627', '183630']);
  assert.deepEqual(units['茄苳里/3'].junior.schools, ['183307', '183511']);
  assert.deepEqual(units['關東里/20'].junior.schools, ['183514']);
  assert.deepEqual(units['關東里/21'].junior.schools, ['183505', '183514']);
  assert.deepEqual(units['香村里/8'].junior.schools, ['183307', '183504']);
});

test('清大附小未錄取才分發西門，客雅里公告外鄰號不推定', () => {
  for (const key of ['興南里/7', '育英里/14', '育英里/27']) {
    const district = units[key].primary;
    assert.equal(district.kind, 'pending');
    assert.deepEqual(district.schools, ['180601', '183605']);
    assert.match(district.conditionLabel, /未能入學者/);
    assert.deepEqual(district.branches[1].result.schools, ['180601']);
  }
  assert.equal(units['客雅里/7'].junior.kind, 'free');
  for (const n of [8, 9, 11, 14, 30, 31, 32, 33, 34, 35]) {
    const district = units['客雅里/' + n].junior;
    assert.equal(district.kind, 'pending');
    assert.deepEqual(district.schools, []);
    assert.equal(district.label, '公告未載明');
  }
});

test('開放學區不取代原學區，管制學校、過渡規定與落日條款保留原文', () => {
  const optional = rules.entries.flatMap(e => e.statements.filter(s => s.role === 'optional'));
  assert.equal(optional.length, 8);
  assert.ok(optional.every(s => s.scope.kind === 'county' && s.sourceText.includes('額滿不再招收')));
  assert.deepEqual(units['水源里/1'].primary.schools, ['183614']);
  const limited = rules.entries.filter(e => e.notes.some(n => n.tags.includes('年級限定')));
  assert.equal(limited.length, 8);
  assert.ok(limited.every(e => e.notes.some(n => n.sourceText.includes('單一學區轉分發'))));
  assert.ok(rules.entries.every(e => e.notes.some(n => n.sourceText.includes('落日條款')) &&
    e.notes.some(n => n.sourceText.includes('兄姐'))));
});
