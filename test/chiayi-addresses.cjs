const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');

const sourceShas = {
  addresses: '94eef1f6e8edeeb7cdb601abc0d50c94eb42d0ab139b2c851e6239e95f848e98',
  villages: '7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb',
};
const westAliases = [
  { from: '磚?里', to: '磚[磘]里', expectedCount: 1956 },
  { from: '磚■里', to: '磚[磘]里', expectedCount: 65 },
];
const regions = [
  {
    code: '10020010',
    addressRegionCode: '1002001',
    records: 56060,
    villages: 39,
    neighborhoods: 652,
    aliases: [],
  },
  {
    code: '10020020',
    addressRegionCode: '1002002',
    records: 67961,
    villages: 45,
    neighborhoods: 768,
    aliases: westAliases,
  },
];

for (const expected of regions) {
  test(`Chiayi ${expected.code} snapshot preserves source records and official village assignments`, () => {
    const directory = path.join(__dirname, '..', 'data', 'regions', expected.code);
    const { sources, ...config } = JSON.parse(
      fs.readFileSync(path.join(directory, 'config.json'), 'utf8'),
    );
    const snapshot = loadInput(path.join(directory, 'input.json.gz'));
    assert.deepEqual(snapshot.config, config);
    assert.equal(config.region.code, expected.code);
    assert.equal(config.region.countyCode, '10020');
    assert.equal(config.addressRegionCode, expected.addressRegionCode);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.deepEqual(config.sourceExclusions ?? [], []);
    for (const [name, sha] of Object.entries(sourceShas)) {
      const { cacheDirectory, ...source } = sources[name];
      assert.equal(source.sha256, sha);
      assert.deepEqual(snapshot.sources[name], source);
    }
    assert.deepEqual(
      config.aliases.map(({ from, to, expectedCount }) => ({ from, to, expectedCount })),
      expected.aliases,
    );
    assert.equal(snapshot.addresses.length, expected.records);
    assert.equal(snapshot.villages.length, expected.villages);
    assert.ok(snapshot.villages.every((village) => village.regionCode === expected.code));

    const officialVillages = new Map(snapshot.villages.map(({ name, code }) => [name, code]));
    if (expected.aliases.length) assert.equal(officialVillages.get('磚[磘]里'), '10020020018');
    const aliases = new Map(config.aliases.map(({ from, to }) => [from, to]));
    const aliasCounts = new Map(config.aliases.map(({ from }) => [from, 0]));
    const neighborhoods = new Set();
    for (const address of snapshot.addresses) {
      assert.equal(address.countyCode, '10020');
      assert.equal(address.regionCode, expected.addressRegionCode);
      if (aliases.has(address.village)) {
        aliasCounts.set(address.village, aliasCounts.get(address.village) + 1);
      }
      const name = aliases.get(address.village) ?? address.village;
      const villageCode = officialVillages.get(name);
      assert.ok(villageCode, `unknown village: ${name}`);
      assert.match(address.neighborhood, /^[1-9][0-9]*$/);
      neighborhoods.add(`${villageCode}~${address.neighborhood}`);
    }
    assert.equal(neighborhoods.size, expected.neighborhoods);
    assert.deepEqual(
      [...aliasCounts],
      expected.aliases.map(({ from, expectedCount }) => [from, expectedCount]),
    );
  });
}

test('the CSV extractor preserves BOM input fields, filters regions and rejects schema mismatches', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chiayi-address-csv-'));
  const extract = path.join(__dirname, '..', 'scripts', 'extract-region.py');
  const file = path.join(directory, 'sample.csv');
  const header = '省市縣市代碼,鄉鎮市區代碼,村里,鄰,街路段,地區,巷,弄,號,橫座標,縱座標';
  const west = '10020,1002002,磚■里,4,玉山路,,,,１號,191234.050,2598765.900';
  const east = '10020,1002001,中央里,6,中山路,,,,１６２號,194095.013,2597696.479';

  function runCsv(source) {
    fs.writeFileSync(file, source);
    const extractFixture = `
import json
import runpy
import sys
from pathlib import Path

extract_csv = runpy.run_path(sys.argv[1])['extract_csv_addresses']
print(json.dumps(extract_csv(Path(sys.argv[2]), '1002001')))
`;
    return spawnSync(
      'python3',
      ['-I', '-c', extractFixture, extract, file],
      { encoding: 'utf8' },
    );
  }

  try {
    const valid = runCsv(`\uFEFF${header}\r\n${west}\r\n${east}\r\n`);
    assert.equal(valid.status, 0, valid.stderr);
    assert.deepEqual(JSON.parse(valid.stdout), [{
      sourceRow: 3,
      countyCode: '10020',
      regionCode: '1002001',
      village: '中央里',
      neighborhood: '6',
      street: '中山路',
      locality: '',
      lane: '',
      alley: '',
      number: '１６２號',
      x: '194095.013',
      y: '2597696.479',
    }]);

    const wrongHeader = runCsv(`${header.replace('村里', '村里別')}\n${east}\n`);
    assert.equal(wrongHeader.status, 1);
    assert.match(wrongHeader.stderr, /unexpected address CSV header/);

    const extraColumn = runCsv(`${header}\n${west},unexpected\n${east}\n`);
    assert.equal(extraColumn.status, 1);
    assert.match(extraColumn.stderr, /sample\.csv:2: expected 11 address columns/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
