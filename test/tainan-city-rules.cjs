const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const data = process.env.TAINAN_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(data, 'district-rules/tainan-city-116/rules.json'));

test('臺南 116 公告核銷兩表所有原列與片段，附設學級不借用代碼', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 116);
  assert.equal(rules.announcement.date, '2026-12-16');
  assert.equal(rules.announcement.regions.length, 37);
  assert.equal(rules.fragmentInventory.length, 479);
  const used = new Set(rules.entries.flatMap(e => [...e.statements, ...e.notes].flatMap(s => s.fragmentIds)));
  assert.deepEqual(used, new Set(rules.fragmentInventory.map(f => f.id)));
  for (const [prefix, count] of [['P', 212], ['J', 65]]) {
    const rows = rules.fragmentInventory.filter(f => f.id.startsWith(prefix + ':')).map(f => f.sourceRowId);
    for (let n = 1; n <= count; n++) assert.ok(rows.includes(String(n)));
  }
  const statements = rules.entries.flatMap(e => e.statements);
  assert.equal(statements.length, 2065);
  assert.equal(statements.filter(s => s.role === 'optional').length, 9);
  assert.equal(rules.entries.flatMap(e => e.notes).filter(n => n.tags.includes('總量管制')).length, 26);
  const renumbered = rules.entries.flatMap(e => e.notes.filter(n => n.tags.includes('歷史說明')).map(n => [e.rowId, n.sourceText.slice(0, 20)]));
  assert.deepEqual(renumbered.map(([row]) => row), ['P:109', 'J:14', 'J:15', 'J:35']);
  assert.match(renumbered[1][1], /安平區國平里/);
  assert.match(renumbered[3][1], /官田區/);
  const cross = statements.find(s => s.crossCounty);
  assert.equal(cross.scope.villageCode, '10010130019');
  assert.ok(cross.schools.includes('104518'));
  assert.equal(rules.entries.filter(e => e.branchName).length, 5);
  assert.ok(!rules.entries.some(e => e.level === 'primary' && e.schoolCode === '114344'));
});

test('逐區判讀 9,690 里鄰，檢查共同學區、名錄缺漏、重列範圍及缺鄰', () => {
  const pending = { primary: 0, junior: 0 };
  const result = {};
  let gaps = 0;
  for (const code of rules.announcement.regions) {
    const input = applySourceExceptions(loadInput(path.join(data, 'regions', code, 'input.json.gz')));
    const { districts, report } = buildDistricts(input, rules);
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual(report.unmatchedFragments, []);
    for (const level of Object.keys(pending)) pending[level] += report.pendingRecords[level];
    for (const g of report.announcementGaps || []) gaps += g.actualRecords;
    const names = new Map(input.villages.map(v => [v.code, v.name]));
    for (const [key, value] of Object.entries(districts)) {
      const [v, n] = key.split('/');
      result[input.config.region.name + names.get(v) + '/' + n] = value;
    }
  }
  assert.equal(Object.keys(result).length, 9690);
  assert.deepEqual(pending, { primary: 16115, junior: 26919 });
  assert.equal(gaps, 1);
  assert.deepEqual(result['安南區梅花里/4'].junior.schools, ['213512', '213513', '213520']);
  assert.deepEqual(result['安南區梅花里/5'].junior.schools, ['213512', '213513']);
  assert.deepEqual(result['新市區大營里/11'].primary.schools, ['114654', '114655']);
  assert.deepEqual(result['新市區大營里/12'].junior.schools, ['113502']);
  assert.equal(result['新市區大營里/13'].junior.kind, 'single');
  assert.deepEqual(result['新市區大營里/13'].junior.schools, ['114515']);
  // 116 學年度調整的範圍
  for (const [unit, level, kind, schools] of [
    ['南區喜北里/1', 'primary', 'free', ['213610', '213611']],
    ['南區喜北里/2', 'primary', 'single', ['213610']],
    ['善化區光文里/4', 'primary', 'free', ['114648', '114650']],
    ['善化區光文里/5', 'primary', 'single', ['114650']],
    ['安平區國平里/19', 'junior', 'single', ['213511']],
    ['安平區國平里/20', 'junior', 'free', ['213505', '213511']],
    ['東區大學里/3', 'primary', 'free', ['213601', '213602']],
    ['東區大學里/5', 'primary', 'single', ['213601']],
  ]) {
    assert.equal(result[unit][level].kind, kind, unit);
    assert.deepEqual(result[unit][level].schools, schools, unit);
  }
  const doubled = result['安南區塩田里/8'].primary;
  assert.equal(doubled.kind, 'pending');
  assert.deepEqual(doubled.schools, ['213628', '213632']);
  assert.match(doubled.label, /海東、鎮海/);
  assert.equal(result['安南區塩田里/7'].primary.kind, 'single');
  assert.ok(!result['東區大學里/14'] && !result['東區大學里/15']);
  assert.deepEqual(result['安平區漁光里/1'].primary.branchNames, ['漁光分校']);
  assert.deepEqual(result['官田區東庄里/1'].primary.schools, ['114721']);
  assert.deepEqual(result['官田區西庄里/1'].primary.schools, ['114721']);
  assert.deepEqual(result['中西區永華里/1'].junior.schools, ['213509', '213510']);
  assert.equal(result['中西區永華里/1'].junior.kind, 'pending');
  assert.ok(result['善化區文昌里/1'].junior.schools.includes('110328'));
  const park = result['新市區三舍里/1'].primary;
  assert.equal(park.kind, 'pending');
  assert.match(park.label, /南科實中國小部/);
  assert.deepEqual(park.branches.map(b => b.result.label), ['南科實中國小部（未列於教育部國小名錄）', '新市國小']);
  for (const key of ['歸仁區沙崙里/1', '歸仁區武東里/1']) {
    assert.deepEqual(result[key].primary.schools, []);
    assert.match(result[key].primary.label, /待核對.*沙崙/);
    assert.deepEqual(result[key].junior.schools, ['114344']);
  }
  assert.equal(result['安南區南興里/25'].primary.label, '公告未載明');
});
