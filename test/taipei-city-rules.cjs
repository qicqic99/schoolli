const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const {
  applySourceExceptions,
} = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.TAIPEI_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(
  path.join(root, 'district-rules/taipei-city-115/rules.json'),
);

test('臺北兩份公告和兩份 CSV 逐校、逐片段核銷', () => {
  assert.equal(rules.complete, true);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.regions.length, 12);
  assert.equal(rules.entries.length, 212);
  assert.equal(rules.entries.filter((e) => e.level === 'primary').length, 140);
  const statements = rules.entries.flatMap((e) => e.statements);
  assert.equal(statements.length, 2373);
  assert.equal(rules.fragmentInventory.length, 2443);
  for (const [prefix, count] of [
    ['P:', 1252],
    ['J:', 898],
  ]) {
    const numbers = rules.fragmentInventory
      .filter((f) => f.rowId.startsWith(prefix) && f.column === 'csv')
      .map((f) => f.csvRow);
    assert.deepEqual(
      numbers,
      Array.from({ length: count }, (_, i) => i + 1),
    );
  }
  const optional = statements.filter((s) => s.role === 'optional');
  assert.equal(optional.length, 8);
  assert.ok(
    optional.every(
      (s) => s.scope.kind === 'county' && s.sourceText.includes('開放大學區制'),
    ),
  );
  assert.ok(
    statements.some(
      (s) =>
        s.crossCounty &&
        s.scope.regionCode === '65000110' &&
        s.schools.includes('014468'),
    ),
  );
  assert.ok(
    rules.entries
      .find((e) => e.schoolCode === '423503')
      .statements.some((s) => s.page === 18 && s.scope.sourceName === '洲美里'),
  );
});

test('各區登記鄰完整涵蓋，保留年級、來源差異、跨縣市與公告漏列', () => {
  const pending = [0, 124, 704, 0, 1414, 2316, 0, 0, 10256, 0, 176, 0];
  const totals = { primary: 0, junior: 0 };
  for (const [i, code] of rules.announcement.regions.entries()) {
    const input = applySourceExceptions(
      loadInput(path.join(root, 'regions', code, 'input.json.gz')),
    );
    const { districts, report } = buildDistricts(input, rules);
    assert.deepEqual(report.untranscribedRows, []);
    assert.deepEqual(report.unmatchedFragments, []);
    assert.deepEqual(report.pendingRecords, { primary: pending[i], junior: 0 });
    for (const unit of Object.values(districts))
      for (const l of Object.keys(totals))
        if (unit[l].kind === 'free') totals[l]++;
    const at = (name, n) =>
      districts[input.villages.find((v) => v.name === name).code + '/' + n];
    if (code === '63000020') {
      assert.equal(at('富台里', 19).primary.label, '公告未載明');
      assert.equal(report.announcementGaps[0].actualRecords, 124);
    }
    if (code === '63000030') {
      const grade = at('臨江里', 1).primary;
      assert.equal(grade.kind, 'pending');
      assert.deepEqual(
        grade.branches.find((b) => b.condition.text.startsWith('6年級')).result
          .schools,
        ['323604'],
      );
      assert.equal(at('臨江里', 6).primary.kind, 'single');
      assert.equal(at('臥龍里', 8).primary.schools.length, 5);
      assert.deepEqual(at('學府里', 7).junior.schools, [
        '333301',
        '333304',
        '333507',
      ]);
    }
    if (code === '63000050')
      assert.equal(at('南福里', 7).primary.kind, 'pending');
    if (code === '63000060') {
      assert.equal(at('朝陽里', 4).primary.kind, 'pending');
      assert.equal(at('朝陽里', 3).primary.kind, 'free');
      assert.equal(at('隆和里', 4).primary.kind, 'pending');
    }
    if (code === '63000070')
      assert.deepEqual(at('糖廍里', 1).junior.schools, ['373302']);
    if (code === '63000090') {
      const district = at('新富里', 1).primary;
      assert.equal(district.kind, 'pending');
      assert.deepEqual(district.schools, ['014657', '393601']);
    }
  }
  assert.deepEqual(totals, { primary: 806, junior: 2342 });
});
