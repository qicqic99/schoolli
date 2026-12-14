const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const root = process.env.HSINCHU_COUNTY_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/hsinchu-county-115/rules.json'));

test('新竹縣 115 學年度合冊、分校、跨縣與附條件大學區', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2026-02-02');
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.regions.length, 13);
  assert.equal(rules.entries.length, 124);
  assert.equal(rules.entries.filter(e => e.branchName).length, 5);
  assert.equal(rules.fragmentInventory.length, 545);
  const all = rules.entries.flatMap(e => e.statements);
  assert.equal(all.length, 536);
  assert.equal(all.filter(s => s.role === 'optional').length, 21);
  assert.equal(all.filter(s => s.crossCounty).length, 2);
  assert.ok(all.some(s => s.crossCounty && s.schools.length === 3 && s.unpaired));
  for (const title of ['田寮國小','尖石國中','六家高中國中部']) {
    const e = rules.entries.find(e => e.sourceRowId.startsWith(title));
    assert.ok(e.notes.some(n => /審定後生效|停招/.test(n.sourceText)));
    assert.ok(!e.statements.some(s => s.role === 'optional'));
  }
});

test('新竹縣 13 區核銷、公告缺漏、街側與跨鄉鎮門牌條件', () => {
  const expected = {10004020:[1469,0],10004050:[3045,298],10004060:[0,432],10004070:[0,408]};
  let units = 0, missing = 0;
  for (const code of rules.announcement.regions) {
    const input = loadInput(path.join(root, 'regions', code, 'input.json.gz'));
    const { districts, addressDistricts, report } = buildDistricts(input, rules);
    units += Object.keys(districts).length;
    missing += (report.announcementGaps || []).reduce((sum,g) => sum + g.actualRecords, 0);
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual(report.addressConditionFailures, []);
    assert.deepEqual([report.pendingRecords.primary,report.pendingRecords.junior], expected[code] || [0,0]);
    function at(name, n) {
      return districts[input.villages.find(v => v.name === name).code + '/' + n];
    }
    function address(text, level) {
      const key = Object.keys(addressDistricts).find(k => k.endsWith('~' + text));
      const [,v,n] = key.split('~');
      return districts[v + '/' + n][level].branches.find(b => b.id === addressDistricts[key][level]).result;
    }
    if (code === '10004010') {
      assert.equal(at('東海里',10).primary.kind, 'free');
      assert.equal(at('隘口里',2).primary.label, '文興國小');
      assert.equal(at('隘口里',1).primary.label, '嘉豐國小');
    }
    if (code === '10004020') {
      assert.equal(at('大鄉里',1).primary.label,'公告未載明');
      assert.equal(at('大鄉里',21).primary.kind,'free');
      assert.equal(at('陸豐里',1).junior.kind,'free');
    }
    if (code === '10004050') {
      const side = Object.keys(addressDistricts).find(k => k.includes('~達生路'));
      const [, village, number] = side.split('~');
      const branch = districts[village + '/' + number].junior.branches.find(
        b => b.id === addressDistricts[side].junior,
      );
      assert.equal(branch.result.kind, 'pending');
      assert.equal(branch.result.schools.length, 2);
      assert.equal(address('民族街85號','junior').label, '新湖國中');
      assert.equal(address('民族街92號','junior').label, '湖口國中');
      assert.equal(address('三民南路236號臨','primary').kind,'free');
      assert.equal(at('鳳山村',3).primary.schools.length, 3);
      assert.equal(at('東興村',1).primary.label,'公告未載明');
    }
    if (code === '10004060') {
      assert.equal(address('新庄子45號','junior').label,'忠孝國中');
      assert.equal(address('新庄子25之2號','primary').label,'山崎國小');
      assert.equal(address('新庄子22號','primary').label,'新豐國小');
    }
    if (code === '10004070') assert.equal(at('下山村',6).primary.kind,'free');
  }
  assert.equal(units,3426);
  assert.equal(missing,5354);
});
