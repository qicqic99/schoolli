const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.KEELUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(path.join(root, 'district-rules/keelung-116/rules.json'));
const names = new Map(rules.directory.map(s => [s.code, s.shortName]));
const units = new Map();

test('兩學制逐列逐片段核銷，七區登記鄰全數有公告', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 116);
  assert.equal(rules.announcement.date, '2026-08-21');
  assert.equal(rules.entries.filter(e => e.level === 'primary').length, 39);
  assert.equal(rules.entries.filter(e => e.level === 'junior').length, 15);
  assert.equal(rules.fragmentInventory.length, 382);
  assert.equal(rules.entries.flatMap(e => e.statements).length, 373);
  for (const [i, code] of rules.announcement.regions.entries()) {
    const input = applySourceExceptions(loadInput(path.join(root, 'regions', code, 'input.json.gz')));
    const { districts, report } = buildDistricts(input, rules);
    for (const field of ['untranscribedRows', 'unmatchedFragments', 'unpairedStatements', 'unmappedLocalities', 'rulesWithoutAddresses'])
      assert.deepEqual(report[field], []);
    assert.equal(report.pendingRecords.primary, [6507, 3679, 1170, 0, 4836, 449, 1496][i]);
    assert.equal(report.pendingRecords.junior, [2150, 2719, 0, 3585, 0, 449, 0][i]);
    for (const [key, outcomes] of Object.entries(districts)) {
      const [v, n] = key.split('/');
      units.set(input.config.region.name + input.villages.find(x => x.code === v).name + n, outcomes);
      for (const level of ['primary', 'junior']) {
        const result = outcomes[level];
        assert.equal(result.kind, result.schools.length > 1 ? 'pending' : 'single');
        assert.equal(result.sources.length, result.schools.length);
      }
    }
  }
  assert.equal(units.size, 3329);
  const check = (key, level, ...expected) =>
    assert.deepEqual(units.get(key)[level].schools.map(code => names.get(code)).sort(), expected.sort());
  check('中正區海濱里12', 'junior', '八斗高中');
  check('中正區海濱里11', 'junior', '正濱國中');
  check('中正區海濱里11', 'primary', '正濱國小');
  check('中正區海濱里12', 'primary', '忠孝國小', '和平國小');
  check('中山區新建里1', 'primary', '成功國小', '港西國小', '安樂國小');
  check('信義區東信里32', 'primary', '東光國小');
  check('信義區義和里8', 'primary', '東信國小');
  check('信義區義和里9', 'primary', '中興國小');
  check('安樂區興寮里26', 'junior', '安樂高中', '建德國中');
  check('安樂區興寮里1', 'junior', '安樂高中');
  check('安樂區興寮里32', 'junior', '武崙國中');
  check('暖暖區暖同里1', 'primary', '暖西國小', '暖暖國小');
  check('暖暖區暖同里12', 'primary', '暖暖國小');
});

test('實驗教育全市開放另列，東信過渡規定只作附註', () => {
  const optional = rules.entries.flatMap(e => e.statements).filter(s => s.role === 'optional');
  assert.ok(optional.every(s => s.scope.kind === 'county' && s.scope.countyCode === '10017'));
  assert.deepEqual(optional.map(s => names.get(s.schools[0])).sort(), ['八堵國小', '南榮國中', '瑪陵國小'].sort());
  const school = rules.entries.find(e => names.get(e.schoolCode) === '東信國小');
  assert.match(school.notes[0].sourceText, /^四、自116學年度起.*東信里第32鄰.*三年級以上學生及其弟妹/);
});
