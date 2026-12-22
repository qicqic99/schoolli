const { test } = require('node:test');
const assert = require('node:assert/strict');
const needsData = require('./needs-data.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { buildInput } = require('./region-builder/helpers.cjs');
const base = require('./fixtures/region-a.json');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const copy = (value) => structuredClone(value);
function statement(id, scope, schools, extra = {}) {
  return {
    id,
    scope: copy(scope),
    schools,
    role: 'primary',
    sourceText: '公告測試原文 ' + id,
    label: schools.join('、'),
    page: 1,
    ...extra,
  };
}
const village = {
  kind: 'village',
  regionCode: '99000010',
  villageCode: '99000010001',
  sourceName: '村里A',
};
const neighbors = (...numbers) => ({
  ...village,
  kind: 'neighborhoods',
  neighborhoods: numbers,
});

test('declared announcement gaps preserve addresses with an empty pending school result', async () => {
  const rules = fixture();
  rules.entries[0].statements = [];
  rules.announcementGaps = [{ id: 'missing-primary', scope: copy(village), level: 'primary',
    pages: [11], reason: '國小表漏列此村', expectedRecords: base.addresses.length }];
  const { region, report } = await build(rules);
  assert.equal(region.districts['99000010001/1'].primary.kind, 'pending');
  assert.deepEqual(region.districts['99000010001/1'].primary.schools, []);
  assert.equal(region.districts['99000010001/1'].primary.label, '公告未載明');
  assert.equal(region.stats.records, base.addresses.length);
  assert.equal(report.rules.announcementGaps[0].actualRecords, base.addresses.length);
});
function fixture() {
  const rules = {
    formatVersion: 1,
    announcement: {
      id: 'test-115',
      authority: '合成縣教育處',
      countyCode: '99000',
      academicYear: 115,
      date: '2026-01-19',
      name: '合成公告',
      url: 'https://example.invalid/rules.pdf',
      sha256: 'a'.repeat(64),
      regions: ['99000010', '99000020'],
      attachments: [],
    },
    complete: false,
    transcribedRows: ['P', 'J'],
    villageNames: [{ ...village, name: '村里A' }],
    directorySources: [],
    directory: ['A', 'B', 'C'].flatMap((code) =>
      ['primary', 'junior'].map((level) => ({
        code,
        level,
        countyCode: '99000',
        regionCode: '99000010',
        name: code,
      })),
    ),
    entries: [
      {
        rowId: 'P',
        schoolCode: 'A',
        level: 'primary',
        regionCode: '99000010',
        statements: [statement('p', village, ['A'])],
        notes: [],
        omitted: [],
      },
      {
        rowId: 'J',
        schoolCode: 'B',
        level: 'junior',
        regionCode: '99000010',
        statements: [statement('j', village, ['B'])],
        notes: [],
        omitted: [],
      },
    ],
  };
  rules.schoolDirectory = { formatVersion: 1, schools: copy(rules.directory), sources: [] };
  return rules;
}
async function build(
  rules,
  { input = copy(base), inventoryRows, extraFragments = [], ...options } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'district-rules-'));
  try {
    const rows = inventoryRows || rules.entries.map((e) => e.rowId);
    const fragments = rules.entries
      .flatMap((e) =>
        [...e.statements, ...e.notes, ...e.omitted].map((s, i) => {
          const id = e.rowId + ':' + i;
          s.fragmentIds = [id];
          return {
            id,
            rowId: e.rowId,
            page: s.page || 1,
            column: 'district',
            sourceText: s.sourceText || s.reason,
          };
        }),
      )
      .concat(extraFragments);
    for (const [key, value] of [
      ['rowInventory', rows],
      ['fragmentInventory', fragments],
      ['schoolDirectory', rules.schoolDirectory],
    ]) {
      const bytes = Buffer.from(JSON.stringify(value));
      const file = key + '.json';
      fs.writeFileSync(path.join(dir, file), bytes);
      rules[key] = { file, sha256: hash(bytes) };
    }
    const rulesPath = path.join(dir, 'rules.json'),
      reportPath = path.join(dir, 'report.json');
    fs.writeFileSync(rulesPath, JSON.stringify(rules));
    const result = await buildInput(input, {
      allowSynthetic: true,
      rulesPath,
      reportPath,
      ...options,
    });
    return { ...result, report: JSON.parse(fs.readFileSync(reportPath)) };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}
test('the public build resolves announcement statements into sourced neighborhood decisions', async () => {
  const { region, report } = await build(fixture());
  const result = region.districts['99000010001/1'].primary;
  assert.equal(result.kind, 'single');
  assert.deepEqual(result.schools, ['A']);
  assert.equal(result.label, 'A');
  assert.deepEqual(result.sources, [
    {
      announcementId: 'test-115',
      statementId: 'p',
      rowId: 'P',
      page: 1,
      sourceText: '公告測試原文 p',
    },
  ]);
  assert.deepEqual(region.schoolCodes, ['A', 'B']);
  assert.deepEqual(report.rules.pendingRecords, { primary: 0, junior: 0 });
});
test('package version 2 distinguishes rule results from a geometry-only build', async () => {
  const withRules = await build(fixture());
  const geometry = await buildInput(copy(base), { allowSynthetic: true });
  for (const { region } of [withRules, geometry]) {
    assert.equal(region.formatVersion, 2);
    assert.equal(region.buildVersion, 'region-builder-v2');
  }
  assert.equal(geometry.region.districts, null);
  assert.equal(Object.keys(withRules.region.districts).length, 4);
});
test('full-width neighborhoods share the package address keys after alias normalization', async () => {
  const input = copy(base);
  input.addresses = [ { ...input.addresses[0], neighborhood: '１２', number: '12號' } ];
  const rules = fixture();
  rules.entries[0].statements.push(statement('twelve', neighbors(12), ['A'], {
    condition: { kind: 'parity', field: 'number', street: '太平路', parity: 'even' },
  }));
  const { region, report } = await build(rules, { input });
  const addressKeys = Object.values(region.positions).flatMap((position) =>
    Object.values(position.registrations).flatMap((registration) => Object.keys(registration.addresses)));
  assert.equal(addressKeys.length, 1);
  assert.deepEqual(Object.keys(region.addressDistricts), addressKeys);
  assert.equal(region.addressDistricts[addressKeys[0]].primary, 'twelve');
  assert.equal(report.rules.branchRecords.find((branch) => branch.statementId === 'twelve').records, 1);
});
test('whole-village exclusions have neighborhood priority and reject the village encoding', async () => {
  const rules = fixture();
  rules.entries[0].statements.push(statement('excluded', {
    ...village, kind: 'neighborhoods', exclude: [4],
  }, ['C'], { overrides: [{ statementId: 'p', reason: '公告指定整村除第4鄰' }] }));
  const { region, report } = await build(copy(rules));
  assert.deepEqual(region.districts['99000010001/1'].primary.schools, ['C']);
  assert.deepEqual(region.districts['99000010001/4'].primary.schools, ['A']);
  assert.equal(report.rules.crossSchoolOverrides.length, 3);
  rules.entries[0].statements[1].scope.kind = 'village';
  await assert.rejects(build(rules), /row P.*exclude.*neighborhoods/);
});
test('school notes require plural tags from the fixed set and validate statement noteTags', async () => {
  for (const note of [
    { tag: '實驗教育' }, { tags: ['自由入學'] }, { tags: '實驗教育' }, { tags: [] },
  ]) {
    const rules = fixture();
    rules.entries[0].notes.push({ ...note, sourceText: '學校附註', page: 1 });
    await assert.rejects(build(rules), /row P.*tags/);
  }
  const rules = fixture();
  rules.entries[0].statements[0].noteTags = ['未知'];
  await assert.rejects(build(copy(rules)), /row P.*noteTags/);
  rules.entries[0].statements[0].noteTags = ['實驗教育'];
  rules.entries[0].notes.push({ tags: ['總量管制', '實驗教育', '年級限定', '新生限定', '有效期間', '過渡規定', '歷史說明'], sourceText: '學校附註', page: 1 });
  const result = await build(rules);
  assert.equal(result.region.districts['99000010001/1'].primary.kind, 'single');
});
test('school identities are checked against the independent derived directory', async () => {
  const rules = fixture();
  rules.directory.push({ code: 'invented', level: 'primary', countyCode: '99000', shortName: '虛構國小' });
  rules.entries[0].schoolCode = 'invented';
  rules.entries[0].statements[0].schools = ['invented'];
  await assert.rejects(build(rules), /row P.*school.*invented/);
});
test('note-only entries still require an official school code and level', async () => {
  const rules = fixture();
  rules.transcribedRows.push('Note');
  rules.entries.push({ rowId: 'Note', schoolCode: 'invented', level: 'primary',
    regionCode: '99000010', statements: [], omitted: [],
    notes: [{ tags: ['歷史說明'], sourceText: '本學年度停辦', page: 1 }] });
  await assert.rejects(build(rules), /row Note.*school.*invented/);
});
test('a same-level single district is absorbed by its mirrored free district', async () => {
  const rules = fixture();
  rules.entries[0].statements.push(statement('free', village, ['A', 'C'], { label: 'A、C自由學區' }));
  rules.entries.push({ rowId: 'C', schoolCode: 'C', level: 'primary', regionCode: '99000010',
    statements: [statement('mirror', village, ['C', 'A'], { label: 'A、C自由學區' })], notes: [], omitted: [] });
  rules.transcribedRows.push('C');
  const { region, report } = await build(rules);
  for (const unit of Object.values(region.districts)) {
    assert.equal(unit.primary.kind, 'free');
    assert.deepEqual(unit.primary.schools, ['A', 'C']);
    assert.equal(unit.primary.label, 'A、C自由學區');
    assert.deepEqual(unit.primary.sources.map((source) => source.statementId), ['free', 'mirror', 'p']);
  }
  assert.deepEqual(report.rules.crossSchoolOverrides, []);
});
test('local scopes retain the Jianguo descriptions and pending school branches', async () => {
  const rules = fixture();
  const local = { ...village, kind: 'local' };
  rules.entries[0].statements = [
    statement('third-fourth', local, ['A'], {
      condition: { kind: 'unknown', text: '建國三、四村' },
      interpretation: { kind: 'local', reason: '公告以聚落切分，對不到鄰' },
    }),
    statement('first-second', local, ['A', 'C'], {
      condition: { kind: 'unknown', text: '建國一、二村' },
      interpretation: { kind: 'local', reason: '公告以聚落切分，對不到鄰' },
      unpaired: { page: 1, reason: '本合成公告只在本列列出' },
    }),
  ];
  const { region, report } = await build(rules);
  const result = region.districts['99000010001/1'].primary;
  assert.equal(result.kind, 'pending');
  assert.deepEqual(result.branches.map((branch) => [branch.condition.text, branch.result.schools]), [
    ['建國一、二村', ['A', 'C']], ['建國三、四村', ['A']],
  ]);
  assert.deepEqual(result.sources.map((source) => source.statementId), ['first-second', 'third-fourth']);
  assert.equal(report.rules.pendingRecords.primary, 4);
  assert.equal(report.rules.interpretations.length, 2);
});
test('a village listed only by a branch school resolves to its parent code and campus name', async () => {
  const rules = fixture();
  rules.entries[0].branchName = '許厝分校';
  const { region } = await build(rules);
  const result = region.districts['99000010001/1'].primary;
  assert.equal(result.kind, 'single');
  assert.deepEqual(result.schools, ['A']);
  assert.deepEqual(result.branchNames, ['許厝分校']);
  assert.equal(result.label, 'A（許厝分校）');
  assert.deepEqual(result.sources.map((source) => source.rowId), ['P']);
});
test('a school in region A resolves its cross-township unit when region B is built', async () => {
  const rules = fixture();
  const villageB = { ...village, regionCode: '99000020', villageCode: '99000020001', sourceName: '村里B' };
  rules.villageNames.push({ ...villageB, name: '村里B' });
  rules.entries[0].statements.push(statement('across', villageB, ['A']));
  rules.entries[1].statements.push(statement('junior-b', villageB, ['B']));
  const regionA = await build(copy(rules));
  const inputB = copy(base);
  inputB.config.region = { ...inputB.config.region, code: '99000020', name: '乙' };
  inputB.config.addressRegionCode = '9900002';
  inputB.config.aliases[0].to = '村里B';
  inputB.villages[0] = { ...inputB.villages[0], code: '99000020001', regionCode: '99000020', name: '村里B' };
  for (const row of inputB.addresses) {
    row.regionCode = '9900002';
    if (row.village === '村里A') row.village = '村里B';
  }
  const { region } = await build(rules, { input: inputB });
  const result = region.districts['99000020001/1'].primary;
  assert.deepEqual(result.schools, ['A']);
  assert.equal(result.kind, 'single');
  assert.deepEqual(result.sources.map((source) => [source.statementId, source.rowId]), [['across', 'P']]);
  assert.deepEqual(Object.keys(region.districts).sort(), ['99000020001/1', '99000020001/2', '99000020001/3', '99000020001/4']);
  assert.ok(!regionA.region.districts['99000020001/1']);
});
test('smaller scopes refine broad rules and mirrored common/free districts absorb member schools', async () => {
  const rules = fixture();
  rules.entries[0].statements[0].scope = {
    kind: 'region',
    regionCode: '99000010',
  };
  rules.entries[0].statements.push(
    statement('common', neighbors(1, 2), ['A', 'C'], { label: 'A、C共同學區' }),
  );
  rules.entries.push({
    rowId: 'C',
    schoolCode: 'C',
    level: 'primary',
    regionCode: '99000010',
    statements: [
      statement('mirror', neighbors(1, 2), ['C', 'A'], {
        label: 'A、C共同學區',
      }),
    ],
    notes: [],
    omitted: [],
  });
  rules.transcribedRows.push('C');
  const { region, report } = await build(rules);
  assert.equal(region.districts['99000010001/1'].primary.kind, 'free');
  assert.deepEqual(region.districts['99000010001/2'].primary.schools, [
    'A',
    'C',
  ]);
  assert.equal(region.districts['99000010001/3'].primary.kind, 'single');
  assert.equal(report.rules.sameSchoolRefinements.length, 2);
  assert.deepEqual(report.rules.crossSchoolOverrides, []);
});
test('transcribed rows and source fragments must be fully and uniquely accounted for', async () => {
  for (const mutate of [
    (r) => r.transcribedRows.push('P'),
    (r) => r.transcribedRows.push('missing'),
    (r) => r.transcribedRows.pop(),
  ]) {
    const r = fixture();
    mutate(r);
    await assert.rejects(build(r), /row.*P|row.*missing|row.*J/i);
  }
  await assert.rejects(
    build(fixture(), {
      extraFragments: [
        {
          id: 'P:unmatched',
          rowId: 'P',
          page: 1,
          column: 'notes',
          sourceText: '不可遺漏',
        },
      ],
    }),
    /P.*unmatched|unmatched.*P/i,
  );
  const r = fixture();
  r.complete = true;
  await assert.rejects(
    build(r, { inventoryRows: ['P', 'J', 'Other'] }),
    /Other/,
  );
});
test('unmirrored free districts stop with the source row unless explicitly marked', async () => {
  const r = fixture();
  r.entries[0].statements[0].schools = ['A', 'C'];
  await assert.rejects(build(copy(r)), /P.*對列|對列.*P/);
  r.entries[0].statements[0].unpaired = { page: 1, reason: '公告只列於此校' };
  const { region, report } = await build(r);
  assert.equal(region.districts['99000010001/1'].primary.kind, 'free');
  assert.equal(report.rules.unpairedStatements[0].rowId, 'P');
});
test('school level/county, county-role and official village mappings are validated at source rows', async () => {
  const cases = [
    [
      (r) => (r.entries[0].statements[0].schools = ['not-a-code']),
      /P.*school/i,
    ],
    [
      (r) =>
        (r.schoolDirectory.schools = r.schoolDirectory.schools.filter(
          (s) => s.code !== 'A' || s.level !== 'primary',
        )),
      /P.*school/i,
    ],
    [
      (r) =>
        (r.schoolDirectory.schools.find(
          (s) => s.code === 'A' && s.level === 'primary',
        ).countyCode = '10001'),
      /P.*跨縣市/,
    ],
    [
      (r) =>
        (r.entries[0].statements[0].scope = {
          kind: 'county',
          countyCode: '99000',
        }),
      /P.*其他可選/,
    ],
    [(r) => (r.entries[0].statements[0].scope.sourceName = '錯名'), /P.*村里/],
  ];
  for (const [mutate, error] of cases) {
    const r = fixture();
    mutate(r);
    await assert.rejects(build(r), error);
  }
  const r = fixture();
  r.schoolDirectory.schools.find((s) => s.code === 'A' && s.level === 'primary').countyCode =
    '10001';
  r.entries[0].statements[0].crossCounty = { sourceText: '跨縣市原文' };
  const { region } = await build(r);
  assert.equal(region.districts['99000010001/1'].primary.kind, 'single');
});
test('cross-school overrides require a used explicit declaration and preserve both row references', async () => {
  const r = fixture();
  r.entries[0].statements.push(statement('small', neighbors(1), ['C']));
  await assert.rejects(build(copy(r)), /P.*取代/);
  r.entries[0].statements[1].overrides = [
    { statementId: 'p', reason: '公告明定小範圍歸C' },
  ];
  const { region, report } = await build(copy(r));
  assert.deepEqual(region.districts['99000010001/1'].primary.schools, ['C']);
  assert.equal(report.rules.crossSchoolOverrides.length, 1);
  assert.equal(report.rules.crossSchoolOverrides[0].replacedStatementId, 'p');
  r.entries[0].statements[1].scope = neighbors(99);
  await assert.rejects(build(r), /P.*未使用.*取代/);
});
test('branch campuses merge by code while smaller branch scopes and gender-specific free districts survive', async () => {
  const r = fixture();
  r.entries.push({
    rowId: 'Branch',
    schoolCode: 'A',
    branchName: '海豐分校',
    level: 'primary',
    regionCode: '99000010',
    statements: [
      statement('branch', neighbors(1, 2), ['A'], { label: 'A（海豐分校）' }),
    ],
    notes: [],
    omitted: [],
  });
  r.transcribedRows.push('Branch');
  r.entries[1].statements[0].condition = { kind: 'student', gender: 'male' };
  r.entries[1].statements.push(
    statement('female', { kind: 'region', regionCode: '99000010' }, ['C'], {
      condition: { kind: 'student', gender: 'female' },
    }),
  );
  r.entries[1].statements.push(
    statement('female-free', neighbors(1), ['B', 'C'], {
      condition: { kind: 'student', gender: 'female' },
      unpaired: { page: 1, reason: '公告未對列' },
    }),
  );
  const { region } = await build(r);
  assert.deepEqual(region.districts['99000010001/1'].primary.branchNames, [
    '海豐分校',
  ]);
  assert.equal(region.districts['99000010001/1'].junior.kind, 'byStudent');
  assert.deepEqual(
    region.districts['99000010001/1'].junior.branches.map((b) => [
      b.condition.gender,
      b.result.kind,
      b.result.schools,
    ]),
    [
      ['male', 'single', ['B']],
      ['female', 'free', ['B', 'C']],
    ],
  );
  assert.deepEqual(region.districts['99000010001/3'].junior.schools, [
    'B',
    'C',
  ]);
});
test('address branches use exact streets, leading lane integers and same-level fallback with source record counts', async () => {
  const input = copy(base);
  input.addresses = input.addresses.slice(0, 1);
  input.addresses[0].village = '別名A';
  for (const [i, lane, street] of [
    [0, '12之3巷', '太平路'],
    [1, '13巷', '太平路'],
    [2, '', '太平路'],
    [3, '無巷', '太平路'],
    [4, '12巷', '太平路二段'],
  ]) {
    const a = {
      ...input.addresses[0],
      x: String(300100 + i),
      village: i === 0 ? '別名A' : '村里A',
      lane,
      street,
      number: '10號',
    };
    if (i === 0) input.addresses[0] = a;
    else input.addresses.push(a);
  }
  const r = fixture();
  r.entries[0].statements.push(
    statement('even', village, ['C'], {
      condition: {
        kind: 'parity',
        field: 'lane',
        street: '太平路',
        parity: 'even',
      },
    }),
  );
  const { region, report } = await build(r, { input });
  const d = region.districts['99000010001/1'].primary;
  assert.equal(d.kind, 'byAddress');
  assert.deepEqual(d.schools, ['A', 'C']);
  const assignments = Object.values(region.addressDistricts).map(
    (x) => x.primary,
  );
  assert.equal(assignments.filter((x) => x === 'even').length, 1);
  assert.equal(report.rules.fallbackRecords.primary, 4);
  assert.equal(
    report.rules.branchRecords.find((b) => b.statementId === 'even').records,
    1,
  );
  assert.deepEqual(
    report.rules.addressConditionFailures.map((x) => x.reason).sort(),
    ['巷欄空白', '無法取得巷整數'],
  );
});
test('unknown conditions use necessary conditions only to exclude and retain an explicit remaining branch', async () => {
  const input = copy(base);
  input.addresses = input.addresses.slice(0, 1);
  for (const [i, lane] of ['2巷', '3巷', ''].entries()) {
    const a = {
      ...input.addresses[0],
      village: i === 0 ? '別名A' : '村里A',
      lane,
      x: String(300100 + i),
    };
    if (i === 0) input.addresses[0] = a;
    else input.addresses.push(a);
  }
  const r = fixture();
  r.entries[0].statements = [
    statement('unknown', village, ['A'], {
      condition: { kind: 'unknown', text: '福興路以西' },
      necessaryCondition: { kind: 'parity', field: 'lane', parity: 'odd' },
    }),
    statement('even', village, ['C'], {
      condition: {
        kind: 'parity',
        field: 'lane',
        street: '太平路',
        parity: 'even',
      },
    }),
  ];
  const { region, report } = await build(r, { input });
  const d = region.districts['99000010001/1'].primary;
  assert.equal(d.kind, 'byAddress');
  const results = Object.entries(region.addressDistricts).map(
    ([key, value]) => [
      key,
      d.branches.find((b) => b.id === value.primary).result,
    ],
  );
  assert.deepEqual(results.find(([k]) => k.includes('2巷'))[1].schools, ['C']);
  assert.equal(results.find(([k]) => k.includes('3巷'))[1].kind, 'pending');
  assert.equal(results.find(([k]) => !k.includes('巷'))[1].label, '公告未載明');
  assert.equal(report.rules.pendingRecords.primary, 2);
  const fallback = fixture();
  fallback.entries[0].statements.push(
    statement('local', neighbors(1), ['C'], {
      condition: { kind: 'unknown', text: '清水溪處' },
      necessaryCondition: { kind: 'parity', field: 'lane', parity: 'odd' },
    }),
  );
  const result = await build(fallback, { input });
  const pending = result.region.districts[
    '99000010001/1'
  ].primary.branches.find((b) => b.result.kind === 'pending').result;
  assert.deepEqual(
    pending.branches.map((b) => [b.condition.text, b.result.schools]),
    [
      ['清水溪處', ['C']],
      ['其餘', ['A']],
    ],
  );
});
test('overlapping address definitions stop even without a doorplate in the intersection', async () => {
  const definitions = [
    [
      { kind: 'range', street: '太平路', from: 100, to: 200 },
      { kind: 'range', street: '太平路', from: 200, to: 300 },
    ],
    [
      { kind: 'parity', street: '太平路', field: 'number', parity: 'even' },
      { kind: 'addresses', addresses: ['太平路12之3號'] },
    ],
  ];
  for (const [a, b] of definitions) {
    const r = fixture();
    r.entries[0].statements.push(
      statement('a', village, ['A'], { condition: a }),
      statement('b', village, ['C'], { condition: b }),
    );
    await assert.rejects(build(r), /P.*重疊/);
  }
});
test('region dependencies exclude other regions, county options and school notes but retain local unmapped names', async () => {
  const r = fixture();
  r.entries[0].statements.push(
    statement(
      'place',
      { kind: 'unmapped', regionCode: '99000010', locality: '保竹' },
      ['A'],
    ),
  );
  const first = await build(copy(r));
  assert.equal(first.report.rules.unmappedLocalities[0].records, 1);
  assert.equal(
    first.region.unmappedLocalities[0].sourceText,
    '公告測試原文 place',
  );
  r.entries.push({
    rowId: 'Other',
    schoolCode: 'C',
    level: 'primary',
    regionCode: '99000020',
    notes: [{ tags: ['實驗教育'], sourceText: '只註記實驗教育', page: 1 }],
    omitted: [],
    statements: [
      statement('other', { kind: 'region', regionCode: '99000020' }, ['C']),
      statement('optional', { kind: 'county', countyCode: '99000' }, ['C'], {
        role: 'optional',
      }),
    ],
  });
  r.transcribedRows.push('Other');
  const second = await build(r);
  assert.deepEqual(first.bytes, second.bytes);
  assert.deepEqual(second.region.schoolCodes, ['A', 'B']);
  assert.equal(second.region.rules[0].announcementId, 'test-115');
  assert.equal(second.region.rules[0].statementsSha256.length, 64);
});
test('road-side and local unknowns stay pending, expose all branches and count every source record', async () => {
  const r = fixture();
  r.entries[0].statements = [
    statement('north', village, ['A', 'C'], {
      condition: { kind: 'unknown', text: '另一條路以北' },
      unpaired: { page: 1, reason: '未對列' },
    }),
    statement('south', village, ['C'], {
      condition: { kind: 'unknown', text: '另一條路以南' },
    }),
  ];
  const { region, report } = await build(r);
  assert.equal(region.districts['99000010001/1'].primary.kind, 'pending');
  assert.equal(region.districts['99000010001/1'].primary.branches.length, 2);
  assert.equal(report.rules.pendingRecords.primary, 4);
});
test('Douliu reproduces the frozen 835 district decisions through the public build', needsData, async () => {
  const { runBuild } = require('../scripts/build-region.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-rules-'));
  try {
    const outputPath = path.join(dir, 'region.json');
    await runBuild({
      inputPath: 'data/regions/10009010/input.json.gz',
      rulesPath: 'data/district-rules/yunlin-115/rules.json',
      outputPath,
      reportPath: path.join(dir, 'report.json'),
    });
    const region = JSON.parse(fs.readFileSync(outputPath));
    const formal = require('./fixtures/douliu-region-package.json');
    const actualBytes = fs.readFileSync(outputPath);
    assert.equal(hash(actualBytes), formal.sha256);
    assert.equal(actualBytes.length, formal.bytes);
    assert.equal(region.generation, formal.generation);
    assert.ok(
      require('node:zlib').gzipSync(actualBytes, { level: 9 }).length <=
        1000000000,
    );
    const baseline = require('./fixtures/douliu-district-legacy.json');
    assert.equal(Object.keys(region.districts).length, 835);
    for (const [key, unit] of Object.entries(baseline.units)) {
      assert.deepEqual(
        ['primary', 'junior'].map((level) => {
          const d = region.districts[key][level];
          return { kind: d.kind, schools: d.schools, label: d.label };
        }),
        unit.results,
        key,
      );
    }
    const pending =
      region.districts[
        Object.keys(baseline.units).find(
          (key) =>
            baseline.units[key].village === '社口里' && key.endsWith('/12'),
        )
      ].primary;
    assert.deepEqual(
      pending.branches.map((b) => b.condition.text),
      ['永昌東街以北', '永昌東街以南'],
    );
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json')));
    assert.deepEqual(report.rules.unmatchedFragments, []);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
test('ranges and enumerated full addresses preserve unhit branches and fall back to larger scopes', async () => {
  const r = fixture();
  r.entries[0].statements[0].scope = { kind: 'region', regionCode: '99000010' };
  r.entries[0].statements.push(
    statement('range', neighbors(1, 2, 3), ['A'], {
      condition: {
        kind: 'range',
        street: '太平路',
        from: 10,
        to: 20,
        parity: 'even',
      },
    }),
    statement('listed', neighbors(1, 2, 3), ['C'], {
      condition: { kind: 'addresses', addresses: ['太平路12之3號'] },
    }),
  );
  // Overlap with a different result is intentionally absent: range limited to odd numbers.
  r.entries[0].statements[1].condition.parity = 'odd';
  const { region, report } = await build(r);
  const d = region.districts['99000010001/1'].primary;
  assert.equal(d.kind, 'byAddress');
  assert.ok(d.branches.some((b) => b.id === 'listed'));
  assert.ok(d.branches.some((b) => b.id === 'range'));
  assert.deepEqual(d.schools, ['A', 'C']);
  assert.equal(report.rules.fallbackRecords.primary, 3);
  const bad = fixture();
  bad.entries[0].statements.push(
    statement('typo', village, ['A'], {
      condition: { kind: 'parity', street: '不存在路', parity: 'odd' },
    }),
  );
  await assert.rejects(build(bad), /P.*街路段.*不存在路/);
});
test('the region CLI accepts a rules file and publishes the same deterministic build report', needsData, () => {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-cli-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        'scripts/build-region.cjs',
        '--input',
        'data/regions/10009010/input.json.gz',
        '--rules',
        'data/district-rules/yunlin-115/rules.json',
        '--output',
        path.join(dir, 'region.json'),
        '--report',
        path.join(dir, 'report.json'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      fs.readFileSync(path.join(dir, 'report.json'), 'utf8'),
    );
    const report = JSON.parse(result.stdout);
    assert.equal(report.rules.untranscribedRows.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
test('the legacy HTML embeds the same sourced decisions instead of school-specific rule code', needsData, () => {
  const { spawnSync } = require('node:child_process');
  // Only the legacy single file is under test; the nationwide site build takes over twenty minutes.
  const built = spawnSync('npm', ['run', 'build:legacy'], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  const html = fs.readFileSync('dist/Douliu-TGOS-Map.html', 'utf8');
  const match =
    /<script type="application\/json" id="district-data">(.*?)<\/script>/s.exec(
      html,
    );
  assert.ok(match, 'legacy build must embed shared rule results');
  const data = JSON.parse(match[1]);
  assert.equal(Object.keys(data).length, 835);
  assert.equal(data['社口里/12'][0].kind, 'pending');
  assert.equal(data['社口里/12'][0].branches.length, 2);
  assert.deepEqual(data['十三里/1'][1].schools, [
    '斗六國中',
    '石榴國中',
    '林內國中',
  ]);
  assert.ok(!html.includes("v==='社口里'"));
});
test('identical male/female outcomes merge and same-code campus notes retain their names', async () => {
  const r = fixture();
  const p = r.entries[0];
  p.statements[0].condition = { kind: 'student', gender: 'male' };
  p.statements.push(
    statement('female', village, ['A'], {
      condition: { kind: 'student', gender: 'female' },
    }),
  );
  r.entries.push({
    rowId: 'Campus',
    schoolCode: 'A',
    level: 'primary',
    branchName: '五榔分校',
    regionCode: '99000010',
    statements: [statement('campus', village, ['A'])],
    notes: [],
    omitted: [],
  });
  r.transcribedRows.push('Campus');
  const { region } = await build(r);
  const d = region.districts['99000010001/1'].primary;
  assert.equal(d.kind, 'single');
  assert.deepEqual(d.branchNames, ['五榔分校']);
  assert.match(d.label, /五榔分校/);
  assert.deepEqual(d.sources.map((s) => s.statementId).sort(), [
    'campus',
    'female',
    'p',
  ]);
});
test('exclusion scopes expand against registered neighborhoods and only single-member rules are absorbed', async () => {
  const r = fixture();
  r.entries[0].statements[0].scope = { kind: 'region', regionCode: '99000010' };
  const scope = {
    ...village,
    kind: 'neighborhoods',
    exclude: [4],
    sourceName: '公告別名',
  };
  r.nameMappings = [
    {
      regionCode: '99000010',
      sourceName: '公告別名',
      villageCode: village.villageCode,
      reason: '正式村里A',
    },
  ];
  for (const school of ['A', 'B', 'C']) {
    const s = statement('shared-' + school, scope, ['A', 'B', 'C'], {
      label: '三校共同學區',
      interpretation: { kind: 'description', reason: '修飾語不再細分同組鄰' },
    });
    if (school === 'A') r.entries[0].statements.push(s);
    else {
      r.entries.push({
        rowId: 'Mirror' + school,
        schoolCode: school,
        level: 'primary',
        regionCode: '99000010',
        statements: [s],
        notes: [],
        omitted: [],
      });
      r.transcribedRows.push('Mirror' + school);
    }
  }
  const { region, report } = await build(copy(r));
  assert.equal(region.districts['99000010001/4'].primary.kind, 'single');
  assert.deepEqual(region.districts['99000010001/1'].primary.schools, [
    'A',
    'B',
    'C',
  ]);
  assert.equal(report.rules.interpretations.length, 3);
  r.entries[0].statements.push(
    statement('different-free', scope, ['A', 'B'], {
      unpaired: { page: 1, reason: '反例' },
    }),
  );
  await assert.rejects(build(r), /Conflicting.*P/);
});
test('missing gender coverage and independent same-level single districts stop at source rows', async () => {
  const r = fixture();
  r.entries[0].statements[0].condition = { kind: 'student', gender: 'male' };
  await assert.rejects(build(r), /P.*female.*公告未載明/);
  const conflict = fixture();
  conflict.entries[0].statements.push(statement('conflict', village, ['C']));
  await assert.rejects(build(conflict), /Conflicting.*P/);
});
test('rules for absent neighbors are warnings and reordering announcement entries cannot change package bytes', async () => {
  const r = fixture();
  r.entries[0].statements.push(statement('absent', neighbors(99), ['A']));
  const first = await build(copy(r));
  assert.deepEqual(first.report.rules.rulesWithoutAddresses, [
    { statementId: 'absent', rowId: 'P', unit: '99000010001/99' },
  ]);
  r.entries.reverse();
  const second = await build(r);
  assert.deepEqual(first.bytes, second.bytes);
});
test('malformed scope and condition contracts fail with their source row', async () => {
  const cases = [
    (s) => (s.condition = { kind: 'future' }),
    (s) =>
      (s.condition = { kind: 'range', street: '太平路', from: 20, to: 10 }),
    (s) => (s.schools = []),
    (s) => (s.scope = { ...village, kind: 'local' }),
  ];
  for (const mutate of cases) {
    const r = fixture();
    mutate(r.entries[0].statements[0]);
    await assert.rejects(build(r), /row P/);
  }
});
test('an unspecified free-enrollment school is pending even alongside the ordinary village district', async () => {
  const r = fixture();
  r.entries[0].statements.push(
    statement('unspecified', village, [], {
      label: '公告未列共用學校',
      condition: { kind: 'unknown', text: '全村列為自由就學區' },
    }),
  );
  const { region } = await build(r);
  const d = region.districts['99000010001/1'].primary;
  assert.equal(d.kind, 'pending');
  assert.deepEqual(d.schools, ['A']);
  assert.equal(d.branches[0].result.label, '公告未列共用學校');
});

test('static branch conflicts are rejected even when their shared neighbor has no registered doorplates', async () => {
  const r = fixture();
  r.entries[0].statements.push(
    statement('a', neighbors(99), ['A'], {
      condition: { kind: 'range', street: '太平路', from: 10, to: 20 },
    }),
    statement('b', neighbors(99), ['C'], {
      condition: { kind: 'range', street: '太平路', from: 20, to: 30 },
    }),
  );
  await assert.rejects(build(r), /P.*重疊/);
});

test('different doorplates at one registration retain distinct full-address and number-range decisions', async () => {
  const input = copy(base);
  const seed = input.addresses[0];
  input.addresses = ['11號', '12之3號', '12之4號', '22號', '無號'].map(
    (number, i) => ({ ...seed, village: i === 0 ? '別名A' : '村里A', number }),
  );
  const r = fixture();
  r.entries[0].statements.push(
    statement('odd-range', village, ['A'], {
      condition: {
        kind: 'range',
        street: '太平路',
        from: 10,
        to: 20,
        parity: 'odd',
      },
    }),
    statement('exact-subnumber', village, ['C'], {
      condition: { kind: 'addresses', addresses: ['太平路12之3號'] },
    }),
  );
  const { region, report } = await build(r, { input });
  assert.equal(region.stats.registrations, 1);
  assert.equal(Object.keys(region.addressDistricts).length, 5);
  const assigned = Object.entries(region.addressDistricts);
  assert.equal(
    assigned.find(([key]) => key.endsWith('12之3號'))[1].primary,
    'exact-subnumber',
  );
  assert.equal(
    assigned.find(([key]) => key.endsWith('12之4號'))[1].primary,
    'p',
  );
  assert.equal(
    assigned.find(([key]) => key.endsWith('11號'))[1].primary,
    'odd-range',
  );
  assert.equal(report.rules.fallbackRecords.primary, 3);
  assert.equal(
    report.rules.addressConditionFailures[0].reason,
    '無法取得號整數',
  );
});

test('an announcement-unpaired flag must include a source page and explanation', async () => {
  const r = fixture();
  r.entries[0].statements[0].schools = ['A', 'C'];
  r.entries[0].statements[0].unpaired = {};
  await assert.rejects(build(r), /P.*公告未對列/);
});

test('announcement gaps reject unused, mismatched and overlapping declarations', async () => {
  for (const variant of ['unused','count','overlap']) {
    const r = fixture();
    if (variant !== 'unused') r.entries[0].statements = [];
    r.announcementGaps = [{ id: 'gap', scope: copy(village), level: 'primary', pages: [11],
      reason: '來源缺漏', expectedRecords: base.addresses.length + (variant === 'count' ? 1 : 0) }];
    if (variant === 'overlap') r.announcementGaps.push({ ...copy(r.announcementGaps[0]), id: 'overlap' });
    await assert.rejects(build(r), /announcementGap/);
  }
});

test('directional conditions retain their source wording inside the applicable student branch', async () => {
  const rules = fixture();
  rules.entries[0].statements.push(statement('south', village, ['C'], {
    studentGender: 'female', condition: { kind: 'unknown', text: '朝陽街以南且另一街以東' },
  }));
  const { region, report } = await build(rules);
  const result = region.districts['99000010001/1'].primary;
  assert.equal(report.rules.pendingRecords.primary, base.addresses.length);
  assert.equal(result.kind, 'byStudent');
  assert.deepEqual(result.branches[0].result.schools, ['A']);
  const female = result.branches[1].result;
  assert.equal(female.kind, 'pending');
  assert.equal(female.branches[0].condition.text, '朝陽街以南且另一街以東');
  assert.deepEqual(female.branches[0].result.schools, ['C']);
});

test('house-number ranges on the street and inside named lanes are distinct from entire lane ranges', () => {
  const { addressMatches, definitionsOverlap } = require('../scripts/district-rules/address.cjs');
  const direct = { kind: 'range', street: '測試街', lane: '', from: 11, to: 19, parity: 'odd' };
  const named = { ...direct, lane: '21巷' };
  const wholeLane = { kind: 'range', street: '測試街', from: 11, to: 19, field: 'lane', parity: 'odd' };
  const row = { street: '測試街', lane: '21巷', number: '15號' };
  assert.equal(addressMatches(direct, row), false);
  assert.equal(addressMatches(named, row), true);
  assert.equal(addressMatches(wholeLane, { ...row, lane: '13巷', number: '2號' }), true);
  assert.equal(definitionsOverlap(direct, named), false);
  assert.equal(definitionsOverlap(direct, wholeLane), false);
  assert.equal(definitionsOverlap(named, wholeLane), false);
  assert.equal(definitionsOverlap({ ...named, lane: '13巷' }, wholeLane), true);
});

test('streets shared by a group of neighborhoods need only occur within that group', async () => {
  const input = copy(base);
  input.addresses[1].street = '中正街';
  const rules = fixture();
  rules.entries[0].statements.push(
    statement('street', neighbors(1, 2), ['A'], {
      condition: { kind: 'range', street: '中正街', from: 1, to: 999 },
    }),
  );
  await build(copy(rules), { input });
  rules.entries[0].statements[1].scope = neighbors(1, 3);
  await assert.rejects(build(rules, { input }), /街路段 中正街/);
});
