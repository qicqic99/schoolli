const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.KAOHSIUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/kaohsiung-city-115/rules.json'));
const units = new Map();
const pending = { primary: 0, junior: 0 };
const unpaired = [];
const detail = {};

for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, report } = buildDistricts(input, rules);
  assert.deepEqual(report.untranscribedRows, []);
  assert.deepEqual(report.unmatchedFragments, []);
  assert.deepEqual(report.addressConditionFailures, []);
  unpaired.push(...report.unpairedStatements.map(s => s.rowId));
  for (const level of Object.keys(pending)) pending[level] += report.pendingRecords[level];
  const names = new Map(input.villages.map(v => [v.code, v.name]));
  for (const [unit, result] of Object.entries(districts)) {
    const [village, n] = unit.split('/');
    units.set(input.config.region.name + names.get(village) + n, result);
  }
  detail[input.config.region.name] = report;
}

test('115 學年度高雄市兩學級及分校逐列核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2026-01-08');
  assert.equal(rules.announcement.attachments.find(a => a.level === 'junior').date, '2026-01-09');
  assert.equal(new Set(rules.announcement.regions).size, 38);
  assert.equal(units.size, 17229);
  assert.equal(rules.entries.length, 335);
  assert.equal(rules.entries.filter(e => e.branchName).length, 4);
  assert.equal(new Set(rules.fragmentInventory.map(f => f.id)).size, 743);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 2278);
  assert.deepEqual(['primary', 'junior'].map(level => rules.directory.filter(s => s.level === level).length), [238, 93]);
  assert.deepEqual(unpaired.sort(), ['J:66', 'P:95']);
  assert.deepEqual(pending, { primary: 18109, junior: 38740 });
  assert.equal(rules.entries.filter(e => e.notes.some(n => n.tags.includes('總量管制'))).length, 28);
  assert.equal(rules.entries.flatMap(e => e.statements).filter(s => s.role === 'optional').length, 23);
});

test('里編組調整保留原學區及需要核對的新舊鄰，公告外鄰別不外推', () => {
  for (const name of ['北美術館里', '南美術館里']) {
    const district = units.get('鼓山區' + name + '1');
    assert.deepEqual(district.primary.schools, ['523604']);
    assert.deepEqual(district.junior.schools, ['523504']);
  }
  assert.deepEqual(units.get('那瑪夏區瑪星哈蘭里1').primary.schools, ['124731']);
  const mixed = units.get('左營區菜福里10').primary;
  assert.equal(mixed.kind, 'pending');
  assert.deepEqual(mixed.schools, ['533603', '533604']);
  const gap = units.get('左營區自助里24').primary;
  assert.equal(gap.label, '公告未載明');
  assert.deepEqual(gap.schools, []);
  assert.equal(detail.左營區.announcementGaps[0].actualRecords, 361);
});

test('當年決議、表下自由學區、跨區三校與分校', () => {
  for (const n of [17, 28]) assert.deepEqual(units.get('鳳山區善美里' + n).primary.schools, ['124605', '124748']);
  assert.deepEqual(units.get('鳳山區文衡里19').primary.schools, ['124742', '124761']);
  assert.deepEqual(units.get('鳳山區文衡里18').primary.schools, ['124742']);
  assert.deepEqual(units.get('楠梓區藍田里8').primary.schools, ['124652', '543608', '543610']);
  assert.match(units.get('六龜區新威里1').primary.label, /廣興國小.*新威分校/);
  assert.match(units.get('小港區桂林里1').junior.label, /中安分校/);
});

test('社區與方位待核對，路名、門牌號段逐筆處理', () => {
  assert.equal(units.get('橋頭區頂鹽里1').junior.kind, 'pending');
  assert.equal(units.get('橋頭區頂鹽里2').junior.kind, 'single');
  assert.equal(units.get('梓官區典寶里14').junior.kind, 'pending');
  const split = units.get('鳳山區誠義里12').junior;
  assert.equal(split.kind, 'pending');
  assert.deepEqual(split.schools, ['124503', '124549']);
  assert.equal(units.get('鳳山區光明里1').primary.kind, 'pending');
  assert.deepEqual(units.get('鳳山區光明里1').primary.schools, ['124602', '124606']);
  assert.equal(units.get('橋頭區頂鹽里1').primary.kind, 'byAddress');
  assert.deepEqual(detail.橋頭區.branchRecords.map(r => r.records).sort((a, b) => a - b), [9, 293]);
  assert.equal(detail.橋頭區.fallbackRecords.primary, 72);
  assert.deepEqual(detail.大樹區.branchRecords.map(r => r.records).sort((a, b) => a - b), [98, 98, 105, 105]);
  assert.equal(detail.大樹區.pendingRecords.primary, 34);
});
