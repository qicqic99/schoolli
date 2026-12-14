const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { validateInventory } = require('../scripts/district-rules/validate.cjs');

const root = process.env.CHANGHUA_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/changhua-current/rules.json'));

test('兩份現行表核銷，保留不同更新日與未標示學年度', () => {
  const a = rules.announcement;
  // The tables carry no academic year. They are the tables in force for 115, so the
  // year is 115 for sorting and the flag keeps the missing label visible.
  assert.equal(a.academicYear, 115);
  assert.equal(a.academicYearUnlabelled, true);
  assert.equal(a.date, '2026-05-08');
  assert.equal(a.attachments.find(f => f.level === 'junior').date, '2025-01-17');
  assert.match(a.policyNotes[0].sourceText, /兄姊/);
  assert.equal(rules.complete, true);
  assert.equal(rules.entries.length, 218);
  assert.equal(rules.fragmentInventory.length, 1077);
  assert.equal(rules.nameMappings.length, 14);
  assert.equal(rules.entries.filter(e => e.branchName).length, 3);
  const statements = rules.entries.flatMap(e => e.statements);
  assert.equal(statements.length, 1177);
  assert.equal(statements.filter(s => s.role === 'optional').length, 4);
  assert.deepEqual(validateInventory(rules), { untranscribedRows: [], unmatchedFragments: [] });
  for (const level of ['primary','junior']) {
    const codes = new Set(rules.entries.filter(e => e.level === level).map(e => e.schoolCode));
    assert.equal(codes.size, level === 'primary' ? 172 : 43);
  }
});

test('全縣學區覆蓋、跨鄉共同學區、現有門牌分支與歧義', () => {
  const pending = {10007060:16, 10007090:6, 10007190:3, 10007200:191};
  let missing = 0, units = 0;
  for (const code of rules.announcement.regions) {
    const input = applySourceExceptions(loadInput(path.join(root,'regions',code,'input.json.gz')));
    const { districts, addressDistricts, report } = buildDistricts(input, rules);
    units += Object.keys(districts).length;
    assert.deepEqual(report.pendingRecords, { primary: pending[code] || 0, junior: 0 });
    missing += Object.values(addressDistricts).filter(v => v.primary === 'unmentioned').length;
    function decision(name,n,address) {
      const village = input.villages.find(v => v.name === name).code;
      const unit = districts[village+'/'+n];
      if (!address) return unit;
      const ids = Object.entries(addressDistricts)
        .filter(([key]) => key.endsWith('~'+village+'~'+n+'~'+address))
        .map(([,v]) => v.primary);
      assert.ok(ids.length, address);
      assert.equal(new Set(ids).size, 1);
      return unit.primary.branches.find(b => b.id === ids[0]).result;
    }
    if (code === '10007060') {
      assert.equal(decision('大崙村',1,'大崙街58號之1').label, '東興國小');
      assert.equal(decision('大崙村',1,'大崙街58號之3').label, '大興國小');
      assert.equal(decision('大崙村',1,'彰鹿路四段臨123號').kind, 'pending');
      assert.equal(decision('頂粘村',12,'頂粘街454號').label, '育新國小');
      assert.equal(decision('大崙村',1).junior.label, '秀水國中');
    }
    if (code === '10007080') {
      assert.equal(decision('北口村',12).junior.kind, 'free');
      assert.equal(decision('北口村',13).junior.label, '彰興國中');
      assert.equal(decision('北口村',13).primary.kind, 'free');
    }
    if (code === '10007090') {
      assert.equal(decision('同安村',13,'中山路68號').label, '公告未載明');
      assert.equal(decision('同安村',13,'大彰路三段臨516號').label, '同安國小');
      assert.equal(decision('同安村',13,'進安路建389號').label, '芬園國小');
    }
    if (code === '10007190') {
      for (const [text, expected] of [
        ['斗苑路一段291號','萬來國小'], ['斗苑路一段292號','北斗國小'],
        ['斗苑路一段270巷5號','北斗國小'], ['新厝巷4之1號','萬來國小'], ['西德街7號','公告未載明'],
      ]) assert.equal(decision('西德里',1,text).label, expected);
      assert.equal(decision('西德里',4,'斗苑路一段386號').label,'北斗國小');
      assert.equal(decision('西德里',4,'斗苑路一段387號').label,'萬來國小');
    }
    if (code === '10007200') {
      assert.equal(decision('外竹里',1).primary.kind,'free');
      assert.equal(decision('外竹里',2).primary.kind,'pending');
      assert.equal(decision('外竹里',2).primary.schools.length,2);
    }
  }
  assert.deepEqual([units, missing], [9258, 9]);
});
