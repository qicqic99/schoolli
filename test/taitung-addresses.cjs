const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = process.env.TAITUNG_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [46160, 5813, 3394, 10166, 3393, 3423, 4190, 3143, 4634, 2616, 858, 1170, 957, 885, 1437, 1432];

test('臺東縣門牌逐列保存號樓、缺字、座標和原始列號，僅明列兩筆排除', () => {
  const rows = new Map(), exclusions = [], noStreet = [];
  let floors = 0, aliases = 0, mappings = 0, villages = 0;
  for (const [i, count] of counts.entries()) {
    const code = String(10014010 + i * 10);
    const folder = path.join(root, 'regions', code);
    const raw = loadInput(path.join(folder, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(readFileSync(path.join(folder, 'config.json')));
    assert.deepEqual(raw.config, config);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(raw.sources.addresses.sha256, 'c6e9ef5ce0561d043cef4106aef9d084e556cc945a9cbba6956fa61fe3f7b273');
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources))
      assert.deepEqual(raw.sources[key], source);
    assert.equal(raw.addresses.length, count);
    const input = applySourceExceptions(raw);
    villages += input.villages.length;
    for (const x of input.sourceExclusions?.records || []) exclusions.push(x.sourceRow);
    for (const a of raw.addresses) {
      assert.equal(a.countyCode, '10014');
      assert.equal(a.regionCode + '0', code);
      assert.ok(!rows.has(a.sourceRow));
      rows.set(a.sourceRow, a);
      if (a.number.includes('樓')) floors++;
      if (!a.street && !a.locality) noStreet.push(a.sourceRow);
    }
    for (const alias of config.aliases) {
      const n = input.addresses.filter(a => a.village === alias.from).length;
      assert.equal(n, alias.expectedCount);
      assert.ok(input.villages.some(v => v.name === alias.to));
      aliases += n;
    }
    for (const mapping of config.schoolAddressMappings || []) {
      mappings++;
      assert.equal(mapping.sourceRows.length, 1);
      assert.equal(addressText(rows.get(mapping.sourceRows[0])), mapping.address);
    }
  }
  assert.deepEqual([rows.size, villages, floors, aliases, mappings], [93671, 139, 9227, 1781, 25]);
  for (let i = 2; i <= rows.size + 1; i++) assert.ok(rows.has(i));
  assert.equal(rows.get(2).number, '３１３號');
  assert.equal(rows.get(13547).number, '４４１號（富岡國民小學）');
  assert.deepEqual(exclusions, [6844, 91578]);
  assert.deepEqual(noStreet, [69950, 80192, 85675, 91578]);
});

test('由16份離線快照重組 BIG5 原檔，逐位元組核對來源摘要', () => {
  const { execFileSync } = require('node:child_process');
  const digest = execFileSync('python3', ['-I', '-c', String.raw`
import gzip, hashlib, json, pathlib, sys
rows = {}
for folder in sorted((pathlib.Path(sys.argv[1]) / "regions").glob("10014???")):
    with gzip.open(folder / "input.json.gz") as stream:
        for row in json.load(stream)["addresses"]:
            rows[row["sourceRow"]] = row
fields = "countyCode regionCode village neighborhood street locality lane alley number x y".split()
sha = hashlib.sha256("省市縣市代碼,鄉鎮市區代碼,村里,鄰,街、路段,地區,巷,弄,號樓,橫坐標,縱坐標\r\n".encode("cp950"))
for i in range(2, 93673):
    sha.update((",".join(rows[i][k] for k in fields) + "\r\n").encode("cp950"))
print(sha.hexdigest())
`, root], { encoding: 'utf8' });
  assert.equal(digest.trim(), 'c6e9ef5ce0561d043cef4106aef9d084e556cc945a9cbba6956fa61fe3f7b273');
});
