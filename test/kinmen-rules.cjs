const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { buildAddressIndex } = require('../scripts/district-rules/address-index.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.KINMEN_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/kinmen-current/rules.json'));
const outcomes = [];
const hits = {};
for (const code of rules.announcement.regions) {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
  const { districts, addressDistricts, report } = buildDistricts(input, rules);
  assert.deepEqual(report.unmatchedFragments, []);
  assert.deepEqual(report.untranscribedRows, []);
  assert.deepEqual(report.addressConditionFailures, []);
  for (const b of report.branchRecords) hits[b.statementId] = b.records;
  for (const [unit, rows] of buildAddressIndex(input).rowsByUnit) {
    for (const row of rows) {
      const outcome = { row };
      for (const level of ['primary', 'junior']) {
        const d = districts[unit][level];
        outcome[level] = d.kind === 'byAddress'
          ? d.branches.find(b => b.id === addressDistricts[row.key][level]).result : d;
      }
      outcomes.push(outcome);
    }
  }
}

test('未標學年度公告逐列核銷，所有可計算陳述的來源筆數固定', () => {
  assert.equal(rules.announcement.academicYearUnlabelled, true);
  assert.equal(rules.announcement.date, '2023-02-06');
  assert.equal(rules.complete, true);
  assert.equal(rules.entries.length, 25);
  assert.equal(rules.fragmentInventory.length, 34);
  assert.equal(outcomes.length, 33169);
  assert.ok(rules.entries.every(e => e.statements.every(s => ['village', 'unmapped'].includes(s.scope.kind))));
  assert.deepEqual(hits, {
    'J:01:10': 149,
    'J:01:11': 353,
    'J:01:12': 15,
    'J:03:15': 1,
    'J:03:16': 46,
    'P:06:13': 1,
    'P:06:14': 46,
    'P:10:5': 94,
    'P:10:6': 149,
    'P:10:7': 15,
    'P:10:8': 56,
    'P:11:2': 353,
    'P:11:3': 15,
    'P:11:4': 149,
    'P:11:5': 15,
    'P:11:6': 56,
    'P:16:5': 1,
    'P:16:6': 46,
    'P:09:2': 98,
    'J:02:11': 450,
    'J:02:12': 15,
    'J:01:13': 165,
    'J:01:14': 71,
    'J:01:15': 164,
    'J:01:16': 157,
    'J:01:8': 191,
    'J:01:9': 438,
    'J:02:10': 166,
    'J:03:10': 195,
    'J:03:11': 1,
    'J:03:12': 133,
    'J:03:13': 145,
    'J:03:14': 5,
    'J:03:17': 221,
    'J:03:8': 404,
    'J:03:9': 298,
    'J:04:8': 166,
    'P:06:10': 133,
    'P:06:11': 145,
    'P:06:12': 5,
    'P:06:15': 221,
    'P:06:5': 191,
    'P:06:6': 438,
    'P:06:9': 1,
    'P:08:2': 249,
    'P:10:3': 165,
    'P:10:4': 71,
    'P:12:2': 166,
    'P:16:7': 221,
    'P:18:2': 404,
    'P:18:3': 298,
    'P:18:4': 195,
    'P:19:1': 164,
    'P:19:2': 157,
    'P:23:2': 130,
    'P:23:3': 39,
    'P:23:4': 53,
  });
});

test('共同學區依地名及道路逐門牌判定，榜林與東州重列保留候選', () => {
  const verify = (predicate, count, level, kind, codes) => {
    const selected = outcomes.filter(({ row }) => predicate(row));
    assert.equal(selected.length, count);
    for (const item of selected) {
      assert.equal(item[level].kind, kind, item.row.key);
      assert.deepEqual(item[level].schools, codes, item.row.key);
    }
  };
  verify(a => a.street === '環島西路二段', 284, 'primary', 'free', ['714603', '714613', '714618']);
  verify(a => a.street === '伯玉路一段', 268, 'primary', 'free', ['714603', '714614']);
  verify(a => a.street === '慈湖路一段', 195, 'junior', 'free', ['714501', '714503']);
  verify(a => a.locality === '后沙', 166, 'junior', 'free', ['714502', '714504']);
  verify(a => a.locality === '泗湖', 94, 'primary', 'single', ['714604']);
  verify(a => a.locality === '后湖', 164, 'primary', 'single', ['714604']);
  verify(a => a.village === '上林村' && !['南塘', '后井'].includes(a.locality),
    188, 'primary', 'free', ['714616', '714620']);
  const repeated = a => ['榜林', '東州'].includes(a.locality);
  verify(repeated, 558, 'primary', 'pending', ['714603', '714614']);
  verify(repeated, 558, 'junior', 'pending', ['714501', '714503']);
  for (const level of ['primary', 'junior']) {
    verify(a => a.regionCode === '0902006', 8, level, 'pending', []);
    assert.equal(outcomes.filter(o => o[level].kind === 'pending').length, 841);
    assert.equal(outcomes.filter(o => o[level].announcementGap).length, 8);
  }
});
