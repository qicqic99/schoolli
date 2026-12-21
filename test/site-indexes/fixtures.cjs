const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { sha256 } = require('../../scripts/region-builder/input.cjs');
const { runBuild } = require('../../scripts/build-region.cjs');
const base = require('../fixtures/region-a.json');
function writeSnapshot(dir, input) {
  fs.mkdirSync(dir, { recursive: true });
  const bytes = zlib.gzipSync(JSON.stringify(input), { level: 9 });
  const file = path.join(dir, 'input.json.gz');
  fs.writeFileSync(file, bytes);
  fs.writeFileSync(
    path.join(dir, 'input-manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      file: 'input.json.gz',
      sha256: sha256(bytes),
      bytes: bytes.length,
    }),
  );
  return file;
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}
function statement(id, regionCode, schools, extra = {}) {
  return {
    id,
    scope: { kind: 'region', regionCode },
    schools,
    role: 'primary',
    sourceText: `來源 ${id}`,
    page: 1,
    label: schools.join('、'),
    ...extra,
  };
}
function fixture() {
  const a = structuredClone(base),
    b = structuredClone(base);
  b.config.region = {
    code: '99000020',
    name: '乙',
    countyCode: '99000',
    countyName: '合成縣',
  };
  b.config.addressRegionCode = '9900002';
  b.config.aliases = [];
  b.villages[0] = {
    ...b.villages[0],
    code: '99000020001',
    name: '村里B',
    regionCode: '99000020',
  };
  b.addresses = [1, 1, 2, 3].map((number, i) => ({
    ...b.addresses[0],
    sourceRow: i + 2,
    regionCode: '9900002',
    village: '村里B',
    neighborhood: '1',
    street: '太平路',
    number: number + '號',
    x: number === 3 ? '300200' : '300100',
    y: '2700100',
  }));
  const schools = [
    {
      code: '990001',
      level: 'primary',
      countyCode: '99000',
      regionCode: '99000010',
      name: '合成甲國小',
      address: '合成縣甲太平路1號',
    },
    {
      code: '990002',
      level: 'primary',
      countyCode: '99000',
      regionCode: '99000020',
      name: '合成乙國小',
      address: '合成縣乙太平路2號',
    },
    {
      code: '990003',
      level: 'junior',
      countyCode: '99000',
      regionCode: '99000020',
      name: '合成國中',
      address: '合成縣乙太平路2號',
    },
  ];
  const rules = {
    formatVersion: 1,
    announcement: {
      id: 'synthetic-115',
      authority: '合成縣教育處',
      countyCode: '99000',
      academicYear: 115,
      date: '2026-01-19',
      name: '合成公告',
      url: 'https://example.invalid/rules',
      sha256: 'a'.repeat(64),
      regions: ['99000010', '99000020'],
      attachments: [],
    },
    complete: true,
    directory: schools,
    directorySources: [],
    villageNames: [
      { regionCode: '99000010', villageCode: '99000010001', name: '村里A' },
      { regionCode: '99000020', villageCode: '99000020001', name: '村里B' },
    ],
    entries: [
      {
        rowId: 'P1',
        schoolCode: '990001',
        level: 'primary',
        regionCode: '99000010',
        statements: [
          statement('a', '99000010', ['990001']),
          statement('b-one', '99000020', ['990001'], {
            condition: { kind: 'range', street: '太平路', from: 1, to: 1 },
          }),
          statement('b-three', '99000020', ['990001'], {
            condition: { kind: 'unknown', text: '太平路路側' },
            necessaryCondition: {
              kind: 'range',
              street: '太平路',
              from: 3,
              to: 3,
            },
          }),
        ],
        notes: [],
        omitted: [],
      },
      {
        rowId: 'P2',
        schoolCode: '990002',
        level: 'primary',
        regionCode: '99000020',
        statements: [
          statement('b-two', '99000020', ['990002'], {
            condition: { kind: 'range', street: '太平路', from: 2, to: 2 },
          }),
        ],
        notes: [],
        omitted: [],
      },
      {
        rowId: 'J1',
        schoolCode: '990003',
        level: 'junior',
        regionCode: '99000020',
        statements: [
          statement('j-a', '99000010', ['990003']),
          statement('j-b', '99000020', ['990003']),
        ],
        notes: [],
        omitted: [],
      },
    ],
  };
  return { a, b, schools, rules };
}
function writeRules(dir, rules, schools) {
  rules = structuredClone(rules);
  const fragments = [];
  for (const entry of rules.entries)
    for (const [i, item] of [
      ...entry.statements,
      ...entry.notes,
      ...entry.omitted,
    ].entries()) {
      const id = entry.rowId + ':' + i;
      item.fragmentIds = [id];
      fragments.push({
        id,
        rowId: entry.rowId,
        page: item.page || 1,
        column: 'district',
        sourceText: item.sourceText || item.reason,
      });
    }
  rules.transcribedRows ??= rules.entries.map((e) => e.rowId);
  for (const [key, value] of Object.entries({
    rowInventory: rules.rowInventory || rules.transcribedRows,
    fragmentInventory: fragments,
    schoolDirectory: { formatVersion: 1, schools, sources: [] },
  })) {
    const file = key + '.json';
    writeJson(path.join(dir, file), value);
    rules[key] = {
      file,
      sha256: sha256(fs.readFileSync(path.join(dir, file))),
    };
  }
  return writeJson(path.join(dir, 'rules.json'), rules);
}
async function prepare(dir, mutate = () => {}, { syntheticOnly = false } = {}) {
  const f = fixture();
  mutate(f);
  const rulesPath = writeRules(path.join(dir, 'rules'), f.rules, f.schools);
  const regions = [];
  for (const input of [f.a, f.b]) {
    const inputPath = writeSnapshot(
        path.join(dir, input.config.region.code),
        input,
      ),
      packagePath = path.join(dir, input.config.region.code + '.json');
    await runBuild({
      inputPath,
      packagePath,
      outputPath: packagePath,
      rulesPath,
      allowSynthetic: true,
    });
    regions.push({ inputPath, packagePath });
  }
  const snapshot = syntheticOnly ? { schools: [], sources: [] }
    : require('../../data/school-directory/moe-115/snapshot.json');
  const directory = {
    formatVersion: 1,
    schools: [...snapshot.schools, ...f.schools],
    sources: snapshot.sources,
  };
  const schoolDirectoryPath = writeJson(
    path.join(dir, 'schools.json'),
    directory,
  );
  return {
    regions,
    rulesPath,
    schoolDirectoryPath,
    schoolDirectorySha256: sha256(fs.readFileSync(schoolDirectoryPath)),
    fixture: f,
  };
}
module.exports = { prepare, fixture, writeRules, writeSnapshot, writeJson };
