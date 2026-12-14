const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput, sha256 } = require('../scripts/region-builder/input.cjs');
const data = process.env.NANTOU_DATA_ROOT || path.resolve(__dirname, '../data');
const dir = path.join(data, 'district-rules/nantou-115');
const rules = loadRules(path.join(dir, 'rules.json'));
const results = new Map();
let branches;
for (const code of rules.announcement.regions) {
  const input = loadInput(path.join(data, 'regions', code, 'input.json.gz'));
  const { districts, report, addressDistricts } = buildDistricts(input, rules);
  results.set(code, { districts, report });
  if (code === '10008040') branches = addressDistricts;
}
function answer(town, village, n, level = 'primary') {
  const region = rules.directory.find(s => s.address.includes('南投縣' + town)).regionCode;
  const v = rules.villageNames.find(x => x.name === village && x.regionCode === region);
  return results.get(region).districts[v.villageCode + '/' + n][level];
}

test('南投 115 學年度兩表 183 列、停辦校、分校與附件全部核銷', () => {
  const raw = fs.readFileSync(path.join(dir, rules.sourceRows.file));
  assert.equal(sha256(raw), rules.sourceRows.sha256);
  const rows = JSON.parse(raw);
  assert.equal(rows.length, 183);
  assert.equal(rows.filter(x => x.id.startsWith('P:')).length, 151);
  assert.equal(rows.filter(x => x.sourceText.includes('停辦')).length, 13);
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.date, '2026-03-04');
  assert.equal(rules.entries.length, 167);
  assert.equal(rules.entries.flatMap(x => x.statements).length, 619);
  assert.equal(rules.fragmentInventory.length, 200);
  assert.deepEqual(rules.entries.flatMap(x => x.sourceRowIds).sort(), rows.map(x => x.id).sort());
  for (const row of rows)
    assert.ok(rules.fragmentInventory.some(f => f.sourceRowId === row.id && f.rowId === row.rowId));
  assert.equal(results.size, 13);
  const counts = { '10008010': [84, 62], '10008040': [425, 970], '10008070': [0, 919],
    '10008120': [1, 0], '10008130': [1, 0] };
  for (const [code, { report }] of results) {
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual(report.rulesWithoutAddresses, []);
    assert.deepEqual([report.pendingRecords.primary, report.pendingRecords.junior], counts[code] || [0, 0]);
  }
});

test('共同學區、跨鄉鎮、跨縣、分校及實驗學校保留範圍', () => {
  for (const [town, village, n, adjacent] of [['埔里鎮','水頭里',11,12],['草屯鎮','敦和里',22,21],
    ['魚池鄉','共和村',12,11],['國姓鄉','南港村',15,11],['仁愛鄉','力行村',7,6]]) {
    assert.equal(answer(town,village,n).kind, 'free');
    assert.equal(answer(town,village,adjacent).kind, 'single');
  }
  assert.match(answer('名間鄉','萬丹村',8).label, /千秋/);
  assert.equal(answer('草屯鎮','上林里',12,'junior').kind, 'free');
  assert.match(answer('仁愛鄉','親愛村',1).label, /含萬大分校/);
  assert.match(answer('仁愛鄉','翠華村',1).label, /翠巒分校/);
  const statements = rules.entries.flatMap(x => x.statements);
  assert.equal(statements.filter(x => x.role === 'optional').length, 4);
  assert.deepEqual(statements.filter(x => x.crossCounty).map(x => x.scope.villageCode),
    ['66000190013', '66000190013']);
});

test('竹山鎮中山里第 17 鄰按附件逐門牌分校，第 7 鄰僅指定巷待核對', () => {
  for (const n of [7, 17]) {
    const result = answer('竹山鎮','中山里',n);
    const rows = Object.entries(branches).filter(([k]) => k.includes('~10008040003~' + n + '~'));
    assert.equal(result.kind, 'byAddress');
    assert.ok(rows.length > 0);
    for (const [key, ids] of rows) {
      const hit = result.branches.find(b => b.id === ids.primary).result;
      if (n === 7) assert.equal(hit.kind, key.includes('鯉南路26之8巷') ? 'pending' : 'single');
      else assert.equal(hit.label, /頂林路(43|49|51|53|55|57|59|61)號$/.test(key) ? '前山國小' : '雲林國小');
    }
  }
  assert.equal(results.get('10008040').report.branchRecords[0].records, 8);
});

test('原鄰入學、接併校與公告未載明分開判讀', () => {
  for (const level of ['primary','junior']) {
    assert.equal(answer('南投市','營北里',43,level).kind, 'pending');
    assert.equal(answer('竹山鎮','中山里',38,level).label, '公告未載明');
  }
  assert.match(answer('南投市','福山里',7).label, /原鄰/);
  assert.match(answer('竹山鎮','大鞍里',1).label, /大鞍國小.*前山國小/);
  assert.match(answer('竹山鎮','瑞竹里',1,'junior').label, /瑞竹國中.*竹山國中/);
  assert.match(answer('鹿谷鄉','秀峰村',1,'junior').label, /瑞峰國中.*鹿谷國中/);
  assert.equal(rules.announcementGaps.reduce((n,g) => n + g.expectedRecords, 0), 8);
});
