const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.HUALIEN_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/hualien-115/rules.json'));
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

test('府函 115 學年度全表、來源片段、自由學區對列與登記鄰皆核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2025-10-29');
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(result.size, 13);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 102);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 23);
  assert.equal(rules.fragmentInventory.length, 216);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 467);
  for (const { report } of result.values()) {
    assert.deepEqual(report.pendingRecords, { primary: 0, junior: 0 });
    for (const field of ['untranscribedRows', 'unmatchedFragments', 'unpairedStatements', 'unmappedLocalities'])
      assert.deepEqual(report[field], []);
  }
});

test('吉昌村、瑞美村調整及整鄉自由學區', () => {
  assert.equal(schools('吉安鄉', '吉昌村', 1, 'primary'), '北昌國小');
  assert.equal(schools('吉安鄉', '吉昌村', 1, 'junior'), '國風國中、自強國中');
  assert.equal(schools('瑞穗鄉', '瑞美村', 3, 'primary'), '瑞穗國小、瑞美國小');
  assert.equal(schools('瑞穗鄉', '瑞美村', 10, 'primary'), '瑞美國小');
  assert.equal(schools('富里鄉', '明里村', 1, 'primary').split('、').length, 8);
  assert.equal(schools('富里鄉', '明里村', 1, 'junior').split('、').length, 3);
  assert.equal(schools('光復鄉', '大安村', 1, 'primary').split('、').length, 5);
});

test('吉安鄉逐號、樓層、之號、弄、跨鄉及除外條款', () => {
  const primary = (v, n, a) => schools('吉安鄉', v, n, 'primary', a);
  assert.equal(primary('仁和村', 31, '南埔新村1號五樓'), '化仁國小');
  assert.equal(primary('勝安村', 25, '自強路49之1號'), '北昌國小');
  assert.equal(primary('福興村', 20, '舊村六街120巷9弄6之1號'), '稻香國小');
  assert.equal(primary('干城村', 3, '博愛街11巷1號'), '南華國小、銅門國小');
  assert.equal(primary('吉安村', 9, '中央路二段238之1號'), '宜昌國小');
  assert.equal(primary('吉安村', 9, '中山路三段99巷10號'), '稻香國小');
  assert.equal(primary('勝安村', 4, '勝安一街1之3號'), '宜昌國小');
  assert.equal(primary('勝安村', 4, '勝安一街46之1號'), '北昌國小');
  assert.equal(schools('花蓮市', '民勤里', 1, 'junior', '水源街36號'), '美崙國中、花崗國中');
});
