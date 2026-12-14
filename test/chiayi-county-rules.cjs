const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const root = process.env.CHIAYI_COUNTY_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/chiayi-county-115/rules.json'));

test('115年公告與內頁日期分列，逐列及逐片段核對，未替兩所缺名錄舊校指定代碼', () => {
  const a = rules.announcement;
  assert.deepEqual([a.academicYear, a.date, a.contentDate, a.attachments[0].contentDate],
    [115, '2026-11-04', '2017-08-01', '2016-08-01']);
  assert.equal(rules.complete, false);
  assert.equal(rules.rowInventory.length, 155);
  assert.equal(rules.fragmentInventory.length, 233);
  assert.equal(rules.entries.length, 153);
  assert.equal(rules.directory.filter(s => s.level === 'primary').length, 120);
  assert.equal(rules.directory.filter(s => s.level === 'junior').length, 25);
  assert.deepEqual(rules.retiredRows.map(r => r.schoolName), ['碧潭國小','灣潭國小']);
  const used = new Set();
  for (const e of [...rules.entries, ...rules.retiredRows]) {
    const items = e.statements ? [...e.statements, ...e.notes, ...e.omitted] : [e];
    assert.ok(items.length);
    for (const item of items) {
      assert.notEqual(item.role, 'optional');
      for (const id of item.fragmentIds) {
        assert.equal(rules.fragmentInventory.find(f => f.id === id).rowId, e.rowId);
        used.add(id);
      }
    }
  }
  assert.deepEqual(used, new Set(rules.fragmentInventory.map(f => f.id)));
  assert.deepEqual(new Set([...rules.transcribedRows,...rules.retiredRows.map(r => r.rowId)]),
    new Set(rules.rowInventory));
});

test('18區兩學級判讀、跨鄉免遷戶籍、重列及缺漏', () => {
  const results = new Map();
  let primary = 0, junior = 0, gaps = 0;
  for (const code of rules.announcement.regions) {
    const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
    const { districts, report } = buildDistricts(input, rules);
    assert.deepEqual(report.untranscribedRows, ['P:37','P:57']);
    assert.deepEqual(report.unmatchedFragments, []);
    const names = new Map(input.villages.map(v => [v.code, v.name]));
    for (const [key, value] of Object.entries(districts)) {
      const [v, n] = key.split('/');
      results.set(input.config.region.name + names.get(v) + n, value);
    }
    primary += report.pendingRecords.primary;
    junior += report.pendingRecords.junior;
    for (const gap of report.announcementGaps || []) gaps += gap.actualRecords;
  }
  assert.deepEqual([results.size, primary, junior, gaps], [5401, 3018, 961, 2750]);
  const get = name => results.get(name);
  assert.deepEqual(get('太保市安仁里10').primary.schools, ['104670','104742']);
  assert.match(get('太保市安仁里10').primary.label, /得免遷戶籍就讀安東/);
  assert.deepEqual(get('太保市安仁里9').primary.schools, ['104670']);
  assert.deepEqual(get('朴子市大葛里23').junior.schools, ['104326']);
  assert.deepEqual(get('朴子市大葛里28').junior.schools, ['104501','104502']);
  assert.equal(get('朴子市大葛里28').primary.label, '公告未載明');
  assert.deepEqual(get('六腳鄉古林村1').primary.schools, ['104640']);
  assert.deepEqual(get('六腳鄉古林村3').primary.schools, ['104643']);
  assert.equal(get('竹崎鄉灣橋村1').junior.schools.length, 3);
  assert.equal(get('竹崎鄉桃源村2').primary.kind, 'pending');
  assert.equal(get('竹崎鄉和平村12').primary.kind, 'pending');
  assert.equal(get('竹崎鄉獅埜村1').junior.kind, 'pending');
  assert.equal(get('番路鄉新福村11').primary.kind, 'pending');
  assert.equal(get('番路鄉觸口村18').primary.schools.length, 13);
  assert.deepEqual(get('梅山鄉太和村1').primary.branchNames, ['太和分校']);
  assert.equal(get('中埔鄉灣潭村6').primary.kind, 'pending');
  assert.equal(get('鹿草鄉碧潭村1').primary.label, '公告未載明');
});
