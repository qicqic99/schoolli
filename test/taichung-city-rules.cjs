const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const {
  applySourceExceptions,
} = require('../scripts/region-builder/source-exceptions.cjs');
const root =
  process.env.TAICHUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const rules = loadRules(
  path.join(root, 'district-rules/taichung-city-115/rules.json'),
);

test('115 學年度全市表逐列核對，國小第 239 列保留名錄缺口', () => {
  assert.equal(rules.complete, false);
  assert.equal(rules.announcement.academicYear, 115);
  assert.equal(rules.announcement.date, '2026-02-23');
  assert.equal(
    rules.announcement.attachments.find((x) => x.filename === 'J.pdf').date,
    '2026-01-29',
  );
  assert.equal(rules.rowInventory.length, 322);
  assert.deepEqual(
    rules.rowInventory.filter((id) => !rules.transcribedRows.includes(id)),
    ['P:239'],
  );
  assert.equal(rules.fragmentInventory.length, 369);
  const statements = rules.entries.flatMap((e) => e.statements);
  assert.equal(statements.length, 1999);
  const used = new Set(
    rules.entries.flatMap((e) =>
      [...e.notes, ...e.statements].flatMap((x) => x.fragmentIds),
    ),
  );
  assert.deepEqual(
    rules.fragmentInventory.filter((f) => !used.has(f.id)).map((f) => f.rowId),
    ['P:239'],
  );
  assert.equal(
    rules.directory.filter((e) => e.level === 'primary').length,
    236,
  );
  assert.equal(rules.directory.filter((e) => e.level === 'junior').length, 83);
  assert.equal(rules.entries.filter((e) => e.branchName).length, 2);
  assert.equal(
    rules.announcementGaps.reduce((s, x) => s + x.expectedRecords, 0),
    2726,
  );
});
test('臺中市 29 區學區判讀、方向、共同學區與門牌條件', () => {
  let primary = 0,
    junior = 0,
    units = 0;
  assert.equal(rules.announcement.regions.length, 29);
  for (const code of rules.announcement.regions) {
    const input = applySourceExceptions(
      loadInput(path.join(root, 'regions', code, 'input.json.gz')),
    );
    const { districts, report } = buildDistricts(input, rules);
    units += Object.keys(districts).length;
    primary += report.pendingRecords.primary;
    junior += report.pendingRecords.junior;
    assert.deepEqual(report.untranscribedRows, ['P:239']);
    if (code === '66000010')
      assert.deepEqual(districts['66000010007/1'].primary.schools, [
        '190601',
        '193601',
      ]);
    if (code === '66000020')
      assert.equal(districts['66000020006/16'].primary.kind, 'pending');
    if (code === '66000120') {
      const result = districts['66000120010/9'].primary;
      assert.equal(result.kind, 'byAddress');
      const branches = result.branches.filter(
        (b) => b.condition.kind === 'parity',
      );
      assert.deepEqual(branches.map((b) => b.condition.parity).sort(), [
        'even',
        'odd',
      ]);
      assert.equal(new Set(branches.flatMap((b) => b.result.schools)).size, 2);
    }
    if (code === '66000170') assert.equal(report.pendingRecords.junior, 14113);
  }
  assert.deepEqual([units, primary, junior], [12536, 16173, 23948]);
});
