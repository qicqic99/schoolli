const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.MIAOLI_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/miaoli-current/rules.json'));
const names = new Map(rules.directory.map(s => [s.code, s.shortName]));
const result = new Map();
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, addressDistricts, report } = buildDistricts(input, rules);
  result.set(input.config.region.name, { districts, addressDistricts, report, villages: input.villages });
}

function schools(town, village, number, level, address) {
  const { districts, addressDistricts, villages } = result.get(town);
  const code = villages.find(v => v.name === village).code;
  let outcome = districts[code + '/' + number][level];
  if (address) {
    const keys = Object.keys(addressDistricts).filter(k => k.endsWith('~' + code + '~' + number + '~' + address));
    assert.ok(keys.length, address);
    const ids = new Set(keys.map(k => addressDistricts[k][level]));
    assert.equal(ids.size, 1);
    outcome = outcome.branches.find(b => ids.has(b.id)).result;
  }
  return outcome.schools.map(c => names.get(c)).sort().join('、');
}

test('全縣 149 列含三個分校、各片段及登記鄰均有核銷', () => {
  assert.equal(result.size, 18);
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.academicYearUnlabelled, true);
  assert.equal(rules.announcement.date, '2026-12-15');
  assert.equal(rules.fragmentInventory.length, 740);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 114);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 35);
  assert.equal(rules.entries.filter(e => e.branchName).length, 3);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 714);
  assert.equal(rules.entries.flatMap(e => e.notes).filter(n => n.tags.includes('總量管制')).length, 10);
  let units = 0, primary = 0, junior = 0;
  for (const { report, districts } of result.values()) {
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.untranscribedRows, []);
    units += Object.keys(districts).length;
    primary += report.pendingRecords.primary;
    junior += report.pendingRecords.junior;
  }
  assert.deepEqual([units, primary, junior], [4752, 294, 2755]);
  assert.deepEqual(rules.announcementGaps.map(g => g.expectedRecords), [1085, 143, 373, 151]);
});

test('跨鄉、跨縣、共同範圍與漏列分開處理', () => {
  assert.equal(schools('竹南鎮', '公舘里', 1, 'primary'), '尖山國小');
  assert.equal(schools('竹南鎮', '大埔里', 1, 'primary'), '大埔國小、頂埔國小');
  assert.equal(schools('頭份市', '上庄里', 1, 'primary'), '六合國小');
  assert.equal(schools('頭份市', '興安里', 1, 'junior'), '興華高中(國中部)');
  assert.equal(schools('西湖鄉', '二湖村', 1, 'primary'), '');
  const { villages, districts } = result.get('造橋鄉');
  const code = villages.find(v => v.name === '平興村').code;
  assert.equal(districts[code + '/5'].junior.kind, 'free');
  assert.equal(districts[code + '/1'].junior.kind, 'pending');
  const cross = rules.entries.flatMap(e => e.statements).filter(s => s.crossCounty);
  assert.deepEqual(cross.flatMap(s => s.schools).filter(c => c.startsWith('18')).sort(), ['183307', '183622']);
});

test('列舉門牌精確比對，號碼範圍按本號，地區可分辨時逐筆判讀', () => {
  assert.equal(schools('通霄鎮', '城南里', 11, 'primary', '城南129號'), '坪頂國小');
  assert.equal(schools('通霄鎮', '城南里', 11, 'primary', '城南129之1號'), '城中國小');
  assert.equal(schools('通霄鎮', '內湖里', 10, 'junior', '內湖103之3號'), '通霄國中');
  assert.equal(schools('通霄鎮', '內湖里', 10, 'junior', '內湖102號'), '烏眉國中');
  assert.equal(schools('西湖鄉', '龍洞村', 8, 'primary', '張屋8號'), '西湖國小');
  assert.equal(schools('西湖鄉', '龍洞村', 8, 'primary', '南坑1號'), '五湖國小');
  assert.equal(schools('後龍鎮', '南港里', 5, 'junior'), '啟新國中');
  assert.equal(schools('後龍鎮', '南港里', 1, 'junior'), '後龍國中、西湖國中');
});
