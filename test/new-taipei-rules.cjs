const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.NEW_TAIPEI_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/new-taipei-city-115/rules.json'));

test('115 學年度新北市各表、附表、分校、跨市與來源片段', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.date, '2026-07-08');
  assert.equal(rules.announcement.regions.length, 29);
  assert.equal(rules.fragmentInventory.length, 1450);
  assert.equal(rules.entries.length, 293);
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 212);
  assert.equal(rules.entries.filter(e => e.branchName === '賢孝校區').length, 1);
  const statements = rules.entries.flatMap(e => e.statements);
  assert.equal(statements.length, 3268);
  assert.equal(statements.filter(s => s.crossCounty).length, 23);
  assert.equal(statements.filter(s => s.role === 'optional' && s.scope.kind === 'county').length, 69);
  for (const [file, n] of [['p.pdf',548],['p.csv',512],['j.pdf',207],['j.csv',183]]) {
    assert.equal(rules.fragmentInventory.filter(f => f.filename === file).length, n);
  }
});

test('板橋留侯里 1 鄰屬板橋國小，光復國小隨兄姐就讀僅列附註', () => {
  const input = applySourceExceptions(loadInput(path.join(root, 'regions/65000010/input.json.gz')));
  const {districts} = buildDistricts(input, rules);
  const village = input.villages.find(v => v.name === '留侯里');
  const answer = districts[village.code + '/1'].primary;
  assert.equal(answer.kind, 'single');
  assert.equal(answer.label, '板橋國小');
  const guangfu = rules.entries.find(e => e.schoolCode === '014796');
  assert.ok(guangfu.statements.some(s => s.role === 'optional' && s.scope.sourceName === '宏翠里'
    && s.noteTags.includes('過渡規定') && s.sourceText.includes('得提出申請隨兄姐就讀')));
});

test('兄姊、證明與缺額申請保留在學校附註', () => {
  for (const [code, text, tag] of [
    ['014760', /隨兄姐/, '過渡規定'],
    ['014791', /隨兄姐/, '過渡規定'],
    ['014801', /隨兄姐/, '過渡規定'],
    ['014762', /有兄姊在修德/, '過渡規定'],
    ['014797', /優先就讀秀峰/, '過渡規定'],
    ['014601', /里辦公處證明/, '總量管制'],
    ['014606', /里辦公處證明/, '過渡規定'],
    ['014311', /有兄姊就讀/, '過渡規定'],
    ['014561', /有兄姊就讀/, '過渡規定'],
    ['014518', /尚有缺額/, '總量管制'],
    ['014520', /尚有缺額/, '總量管制'],
  ]) {
    const entry = rules.entries.find(e => e.schoolCode === code);
    assert.ok([...entry.notes, ...entry.statements].some(item =>
      (item.tags || item.noteTags)?.includes(tag) && text.test(item.sourceText)), code);
  }
});

test('新北市逐區核銷並檢查分鄰、跨縣市、學生條件、門牌與公告缺漏', () => {
  const pending = [
    [2087, 0], // 板橋區
    [4076, 0], // 三重區
    [91, 0], // 中和區
    [0, 81381], // 永和區
    [0, 687], // 新莊區
    [0, 1613], // 新店區
    [0, 0], // 樹林區
    [0, 0], // 鶯歌區
    [0, 0], // 三峽區
    [25005, 2315], // 淡水區
    [11, 0], // 汐止區
    [0, 0], // 瑞芳區
    [0, 0], // 土城區
    [0, 0], // 蘆洲區
    [0, 0], // 五股區
    [0, 0], // 泰山區
    [1460, 7], // 林口區
    [0, 0], // 深坑區
    [0, 0], // 石碇區
    [0, 0], // 坪林區
    [171, 0], // 三芝區
    [0, 0], // 石門區
    [0, 0], // 八里區
    [0, 0], // 平溪區
    [0, 0], // 雙溪區
    [0, 0], // 貢寮區
    [0, 0], // 金山區
    [0, 0], // 萬里區
    [0, 0], // 烏來區
  ];
  const totals = {primary: 0, junior: 0};
  const gaps = {primary: 0, junior: 0};
  for (const [i,code] of rules.announcement.regions.entries()) {
    const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
    const {districts, report, addressDistricts} = buildDistricts(input, rules);
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual([report.pendingRecords.primary, report.pendingRecords.junior], pending[i]);
    totals.primary += report.pendingRecords.primary;
    totals.junior += report.pendingRecords.junior;
    for (const gap of report.announcementGaps || []) gaps[gap.level] += gap.actualRecords;
    const at = (name,n) => districts[input.villages.find(v => v.name === name).code + '/' + n];
    if (code === '65000010') assert.ok(at('聯翠里',1).primary.branches.some(b=>b.condition.text.includes('來源')));
    if (code === '65000040') {
      const answer = at('網溪里', 1).junior;
      assert.equal(answer.kind, 'pending');
      assert.deepEqual(answer.schools, ['014516', '014517']);
      assert.match(answer.label, /身分證/);
    }
    if (code === '65000050') assert.deepEqual(report.branchRecords.map(x=>x.records).sort((a,b)=>a-b), [144,159]);
    if (code === '65000100') {
      const decision = at('新興里',5).junior;
      assert.equal(decision.kind, 'byAddress');
      const resolve = text => {
        const key = Object.keys(addressDistricts).find(k => k.endsWith('~'+text));
        return decision.branches.find(b => b.id === addressDistricts[key].junior).result.label;
      };
      assert.match(resolve('新興街84號十五樓'), /淡水國中/);
      assert.match(resolve('新興街84號十四樓'), /正德國中/);
      assert.equal(at('新興里',17).junior.label,'公告未載明');
    }
    if (code === '65000110') {
      assert.equal(at('宜興里',1).primary.schools.length,3);
      assert.match(at('長青里',1).junior.label,/內湖國中/);
    }
    if (code === '65000170') {
      assert.equal(at('文湖里',24).junior.kind,'byAddress');
      assert.equal(report.fallbackRecords.junior,0);
      assert.equal(report.branchRecords.reduce((n,x)=>n+x.records,0),219);
    }
  }
  assert.deepEqual(totals, {primary: 32901, junior: 86003});
  assert.deepEqual(gaps,{primary:110,junior:8});
});
