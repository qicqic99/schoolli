const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');

const root = process.env.TAOYUAN_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/taoyuan-city-115/rules.json'));

test('桃園市 13 份公告逐校合併，跨區保留原列與頁碼，跨縣市保留原校名', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.attachments.length, 12);
  assert.equal(rules.announcement.regions.length, 13);
  assert.equal(rules.entries.length, 250);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 188);
  const rows = rules.entries.flatMap(e => e.sourceRows);
  assert.equal(rows.length, 326);
  assert.equal(rows.filter(r => r.lastPage > r.page).length, 3);
  assert.equal(rules.fragmentInventory.length, 2159);
  const statements = rules.entries.flatMap(e => e.statements);
  assert.equal(statements.length, 1932);
  assert.equal(statements.filter(x => x.role === 'optional').length, 3);
  assert.equal(statements.filter(x => x.crossCounty).length, 35);
  assert.equal(rules.directory.filter(x => x.countyCode !== '68000').length, 5);
  assert.equal(statements.filter(x => x.condition?.kind === 'unknown').length, 36);
  for (const fragment of rules.fragmentInventory)
    assert.ok(fragment.filename.endsWith('區.pdf') && fragment.page > 0);
});

test('桃園市登記里鄰全數判讀，核對門牌分支、自由學區、未載明及待核對', () => {
  const pending = [
    [7, 1662], [0, 0], [274, 0], [0, 0], [0, 0], [0, 435], [0, 0],
    [1049, 475], [408, 0], [9, 6], [0, 0], [537, 159], [0, 0],
  ];
  for (const [i, [primary, junior]] of pending.entries()) {
    const code = String(68000010 + 10 * i);
    const input = loadInput(path.join(root, 'regions', code, 'input.json.gz'));
    const { districts, addressDistricts, report } = buildDistricts(input, rules);
    assert.deepEqual(report.pendingRecords, { primary, junior }, code);
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.untranscribedRows, []);
    const result = (name, number, level, text) => {
      const village = input.villages.find(v => v.name === name).code;
      const unit = districts[village + '/' + number][level];
      if (!text) return unit;
      const key = Object.keys(addressDistricts).find(k => k.endsWith('~' + village + '~' + number + '~' + text));
      assert.ok(key, text);
      return unit.branches.find(b => b.id === addressDistricts[key][level]).result;
    };
    if (i === 0) {
      assert.match(result('福林里', 19, 'junior', '建新街320號').label, /建國國中/);
      assert.match(result('福林里', 19, 'junior', '建新街171號').label, /福豐國中/);
      assert.equal(result('武陵里', 4, 'junior').kind, 'pending');
    }
    if (i === 1) {
      assert.equal(result('過嶺里', 6, 'primary').schools.length, 4);
      assert.equal(result('過嶺里', 7, 'primary').schools.length, 3);
    }
    if (i === 2) {
      assert.match(result('仁和里', 14, 'primary', '永昌路383號').label, /員樹林/);
      assert.equal(result('仁武里', 17, 'primary').kind, 'pending');
    }
    if (i === 5) assert.equal(result('五權里', 14, 'junior').kind, 'pending');
    if (i === 7) {
      assert.equal(report.announcementGaps.length, 4);
      assert.equal(result('瑞興里', 22, 'primary').label, '公告未載明');
      assert.match(result('大發里', 6, 'primary', '福德一路177巷100號').label, /永吉/);
      assert.match(result('大發里', 6, 'primary', '福德一路189號').label, /鳳鳴/);
    }
    if (i === 8) assert.equal(result('中山里', 45, 'primary').kind, 'pending');
  }
});
