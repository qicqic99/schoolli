const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildInput } = require('./region-builder/helpers.cjs');
const fixture = require('./fixtures/region-a.json');

function excludedInput() {
  const input = structuredClone(fixture);
  const fields = { ...input.addresses[0], neighborhood: '0', number: '58之3號' };
  delete fields.sourceRow;
  input.addresses.push({ ...fields, sourceRow: 100 });
  input.config.sourceExclusions = [{ sourceSha256: input.sources.addresses.sha256,
    sourceRow: 100, fields, reason: '來源鄰別為 0，未收錄', expectedCount: 1 }];
  return input;
}

test('an explicitly excluded source record is disclosed without a registration or district', async () => {
  const input = excludedInput();
  const { region, bytes } = await buildInput(input, { allowSynthetic: true });
  assert.equal(region.stats.records, fixture.addresses.length);
  assert.equal(region.sourceExclusions.sourceRecords, fixture.addresses.length + 1);
  assert.equal(region.sourceExclusions.collectedRecords, fixture.addresses.length);
  assert.equal(region.sourceExclusions.excludedRecords, 1);
  assert.equal(region.sourceExclusions.records[0].address, '太平路58之3號');
  assert.equal(region.sourceExclusions.records[0].reason, '來源鄰別為 0，未收錄');
  assert.deepEqual(region.sourceExclusions.records[0].fields, input.config.sourceExclusions[0].fields);
  input.addresses.reverse();
  input.addresses.forEach((row, i) => { row.sourceRow = i + 1; });
  assert.deepEqual((await buildInput(input, { allowSynthetic: true })).bytes, bytes);
});

test('source exclusions fail closed when count, content, source or definition is wrong', async () => {
  for (const [change, error] of [
    [(i) => { i.config.sourceExclusions[0].expectedCount = 2; }, /expected 2, actual 1/],
    [(i) => { i.addresses.at(-1).number = '58之4號'; }, /expected 1, actual 0/],
    [(i) => { i.config.sourceExclusions[0].sourceSha256 = 'f'.repeat(64); }, /invalid source SHA/],
    [(i) => { delete i.config.sourceExclusions[0].fields.x; }, /invalid source SHA/],
    [(i) => { i.config.sourceExclusions.push(structuredClone(i.config.sourceExclusions[0])); }, /duplicate source identity/],
  ]) {
    const input = excludedInput();
    change(input);
    await assert.rejects(buildInput(input, { allowSynthetic: true }), error);
  }
});

test('reviewed unnamed village shapes are omitted only from the region and listed in the report', async () => {
  const input = structuredClone(fixture);
  const omitted = { ...structuredClone(input.villages[0]), code: '99000010S01', name: '', note: '未編定村里' };
  input.villages.push(omitted);
  input.config.omittedVillages = [{ code: omitted.code, note: '未編定村里', reason: '全站界線與行政例外資產承載' }];
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'source-exception-report-'));
  try {
    const reportPath = path.join(dir, 'report.json');
    const { region } = await buildInput(input, { allowSynthetic: true, reportPath });
    assert.equal(region.villages[omitted.code], undefined);
    assert.deepEqual(JSON.parse(fs.readFileSync(reportPath)).omittedVillages, input.config.omittedVillages);
    assert.equal(region.sourceExclusions, undefined);
    input.villages.at(-1).name = '已編定村';
    await assert.rejects(buildInput(input, { allowSynthetic: true }), /omittedVillages/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
