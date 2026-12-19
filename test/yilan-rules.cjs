const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { matches, resolveDistrict } = require('../scripts/district-rules/resolve.cjs');
const { validateInventory, validateMirrors, validateStatements, validateAddressDefinitions } =
  require('../scripts/district-rules/validate.cjs');

const root = process.env.YILAN_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'pending-district-rules/yilan-115/rules.json'));
const schools = new Map(rules.directory.map(s => [s.code, s.shortName]));
const all = rules.entries.flatMap(e => e.statements.map(s => ({
  ...s, level: e.level, owner: e.schoolCode, rowId: e.rowId, branchName: e.branchName,
})));

function decide(region, village, number, level, street = '', house = 1, lane = '') {
  const v = rules.villageNames.find(x => x.name === village && x.regionCode === region);
  assert.ok(v, village);
  const selected = all.filter(s => s.level === level && s.role === 'primary'
    && matches(s, region, v.villageCode, number));
  const result = resolveDistrict(selected, {
    source: s => ({ statementId: s.id }),
    unit: v.villageCode + '/' + number,
    report: { sameSchoolRefinements: [], crossSchoolOverrides: [], addressConditionFailures: [] },
    row: { street, number: house + '號', lane, locality: '', alley: '' },
  });
  return [result.kind, ...result.schools.map(code => schools.get(code)).sort()];
}

test('115 年修正表每列及每個片段均有去向，慈心國小部不借碼', () => {
  assert.equal(rules.announcement.date, '2025-12-29');
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.complete, false);
  assert.equal(rules.rowInventory.length, 106);
  assert.equal(rules.fragmentInventory.length, 231);
  assert.equal(all.length, 675);
  assert.deepEqual(validateInventory(rules).untranscribedRows, ['P:55']);
  assert.equal(rules.unresolvedRows[0].sourceRowId, '慈心華德福(國小部)');
  assert.equal(rules.unresolvedRows[0].schoolCode, undefined);
  const rows = [...rules.entries, ...rules.unresolvedRows];
  const ids = rows.flatMap(e => [...e.statements, ...e.notes, ...e.omitted].flatMap(s => s.fragmentIds));
  assert.deepEqual(new Set(ids), new Set(rules.fragmentInventory.map(f => f.id)));
  assert.equal(new Set(rows.map(e => e.rowId)).size, 106);
  for (const [level, count] of [['primary', 76], ['junior', 27]]) {
    assert.equal(new Set(rules.entries.filter(e => e.level === level).map(e => e.schoolCode)).size, count);
  }
});

test('12 區 NLSC 村里、學校代碼、共同學區鏡像、門牌條件無重疊', () => {
  assert.equal(rules.announcement.regions.length, 12);
  assert.equal(rules.villageNames.length, 237);
  for (const code of rules.announcement.regions) {
    const villages = rules.villageNames.filter(v => v.regionCode === code)
      .map(v => ({ code: v.villageCode, name: v.name }));
    validateStatements(rules, all, { config: { region: { code } }, villages });
    validateAddressDefinitions(all, code);
    // 純規則測試，取公告最大鄰號再加一個界外測值，不代表實際登記。
    const numbers = new Set(Array.from({ length: 72 }, (_, i) => i + 1));
    validateMirrors(all, code, new Map(villages.map(v => [v.code, numbers])));
  }
  assert.equal(rules.nameMappings[0].sourceName, '頭分');
  assert.equal(all.filter(s => s.scope.kind === 'unmapped')[0].scope.locality, '忠孝村');
});

test('合併儲存格、跨鄉鎮三校及分校', () => {
  assert.deepEqual(decide('10002030', '聖愛里', 12, 'primary'), ['free', '士敏國小', '永樂國小', '蘇澳國小']);
  assert.deepEqual(decide('10002030', '聖愛里', 13, 'primary'), ['free', '蘇澳國小', '馬賽國小']);
  assert.deepEqual(decide('10002110', '崙埤村', 1, 'junior'), ['free', '三星國中', '內城國中', '大同國中']);
  assert.equal(rules.entries.find(e => e.rowId === 'P:48').branchName, '化育分校');
  assert.equal(rules.entries.find(e => e.rowId === 'P:58').branchName, '中山分校');
});

test('永美村單雙巷優先於巷內號碼，美和路二段排除197巷', () => {
  const lookup = (...args) => decide('10002080', '永美村', 7, ...args);
  assert.deepEqual(lookup('primary', '鹿安路', 1, '2巷'), ['free', '清溝國小', '順安國小']);
  assert.deepEqual(lookup('primary', '鹿安路', 2, '3巷'), ['single', '順安國小']);
  assert.deepEqual(lookup('junior', '鹿安路', 2), ['free', '東光國中', '順安國中']);
  assert.deepEqual(lookup('junior', '美和路二段', 1, '197巷'), ['free', '東光國中', '順安國中']);
  assert.deepEqual(lookup('junior', '美和路二段', 1, '198巷'), ['single', '順安國中']);
});

test('大義村號碼範圍、單號、列舉及回退', () => {
  const lookup = (n, ...args) => decide('10002100', '大義村', n, 'primary', ...args);
  assert.deepEqual(lookup(8, '尚健三路二段', 23, '88巷'), ['single', '萬富國小']);
  assert.deepEqual(lookup(8, '尚健三路二段', 24, '88巷'), ['single', '大洲國小']);
  assert.deepEqual(lookup(8, '大義七路', 369), ['single', '萬富國小']);
  assert.deepEqual(lookup(10, '上將路三段', 743), ['single', '萬富國小']);
  assert.deepEqual(lookup(10, '上將路三段', 742), ['single', '大洲國小']);
});

test('重疊、舊版漏列、缺碼與未載街路的條件保留待核對', () => {
  assert.deepEqual(decide('10002060', '美城村', 4, 'primary'), ['pending', '古亭國小', '玉田國小']);
  assert.deepEqual(decide('10002060', '過嶺村', 1, 'primary'), ['pending', '過嶺國小']);
  assert.deepEqual(decide('10002080', '珍珠村', 10, 'primary'), ['pending', '冬山國小', '順安國小']);
  assert.deepEqual(decide('10002050', '玉光村', 1, 'junior', '', 4), ['pending', '吳沙國中', '礁溪國中']);
  assert.deepEqual(decide('10002050', '玉光村', 1, 'junior', '', 5), ['single', '吳沙國中']);
  assert.deepEqual(decide('10002050', '吳沙村', 27, 'primary', '', 80), ['single', '龍潭國小']);
});
