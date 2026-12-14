const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');

const root = process.env.PINGTUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/pingtung-115/rules.json'));
const units = new Map();
const pending = { primary: 0, junior: 0 };
const streets = {};
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, report } = buildDistricts(input, rules);
  assert.deepEqual(report.unmatchedFragments, []);
  assert.deepEqual(report.untranscribedRows, []);
  for (const level of Object.keys(pending)) pending[level] += report.pendingRecords[level];
  const names = new Map(input.villages.map(v => [v.code, v.name]));
  for (const [key, value] of Object.entries(districts)) {
    const [village, n] = key.split('/');
    units.set(input.config.region.name + names.get(village) + n, value);
  }
  for (const branch of report.branchRecords) streets[branch.statementId] = branch.records;
}

test('屏東 115 學年度兩份公告、分校與跨頁片段全部核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2026-01-27');
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.regions.length, 33);
  assert.equal(rules.announcement.attachments.find(x => x.filename === 'junior.pdf').pages, 6);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 175);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 39);
  assert.equal(rules.entries.filter(e => e.branchName).length, 14);
  assert.equal(new Set(rules.fragmentInventory.map(f => f.id)).size, 461);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 1009);
  assert.equal(units.size, 7062);
  assert.deepEqual(pending, { primary: 12754, junior: 186 });
});

test('重列與共同學區分開，跨鄉與鄰號排除皆依公告', () => {
  assert.equal(units.get('春日鄉春日村1').junior.schools.length, 4);
  assert.equal(units.get('長治鄉榮華村1').primary.schools.length, 3);
  assert.equal(units.get('長治鄉榮華村4').primary.schools.length, 2);
  assert.equal(units.get('九如鄉東寧村8').primary.label, '九如國小');
  assert.equal(units.get('九如鄉東寧村9').primary.label, '惠農國小');
  assert.equal(units.get('屏東市豐榮里11').primary.kind, 'pending');
  assert.equal(units.get('三地門鄉口社村1').junior.kind, 'pending');
  assert.equal(units.get('東港鎮新街里3').junior.label, '東港高中國中部');
  assert.equal(units.get('東港鎮新街里4').junior.label, '東新國中');
});

test('道路、部落與公告缺漏不當成全村確定答案', () => {
  assert.equal(units.get('九如鄉玉泉村10').primary.kind, 'pending');
  assert.match(units.get('屏東市楠樹里1').primary.conditionLabel, /仁愛路/);
  assert.match(units.get('恆春鎮鵝鑾里1').primary.conditionLabel, /帆船路/);
  assert.deepEqual(Object.values(streets).sort((a,b) => a-b), [2, 99, 104, 108, 172, 554]);
  for (const n of [7, 8]) {
    const result = units.get('牡丹鄉四林村' + n).primary;
    assert.equal(result.label, '公告未載明');
    assert.deepEqual(result.schools, []);
  }
  const all = rules.entries.flatMap(e => e.statements);
  assert.ok(all.some(s => s.scope.locality === '三和村' && s.scope.kind === 'unmapped'));
  assert.ok(all.some(s => s.scope.regionCode === '64000310' && s.crossCounty && s.schools.includes('124699')));
});
