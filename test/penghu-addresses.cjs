const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');
const { addressText } = require('../scripts/region-builder/keys.cjs');

const root = path.resolve(process.env.PENGHU_DATA_ROOT || path.join(__dirname, '../data'));
const records = [25263, 6010, 3408, 3297, 1594, 1183];

test('澎湖六鄉市無缺列，保留重複門牌、樓層及原始座標，別名與校址對照可追溯', () => {
  let row = 2, floors = 0, mappings = 0;
  for (const [i, count] of records.entries()) {
    const code = String(10016010 + i * 10);
    const dir = path.join(root, 'regions', code);
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    assert.deepEqual(raw.config, config);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(raw.sources.addresses.coordinateReferenceSystem, 'EPSG:3825');
    assert.equal(sources.addresses.sha256, '5342fe758db86d8d93294d9e8a0086e113fb167d1d991546d197a9da635cef9b');
    assert.equal(raw.sources.addresses.sha256, sources.addresses.sha256);
    const { addresses, villages } = applySourceExceptions(raw);
    assert.equal(villages.length, [33, 22, 15, 11, 9, 6][i]);
    assert.equal(addresses.length, count);
    const start = row;
    for (const a of addresses) {
      assert.equal(a.sourceRow, row++);
      assert.equal(a.regionCode, code.slice(0, -1));
      assert.equal(a.countyCode, '10016');
      if (a.number.includes('樓')) floors++;
    }
    assert.equal(new Set(addresses.map(a => a.village + '/' + a.neighborhood)).size, [628, 241, 179, 167, 131, 61][i]);
    if (!i) assert.equal(addresses.filter(a => a.village === '嵵裡里').length, 352);
    for (const mapping of config.schoolAddressMappings) {
      mappings++;
      for (const n of mapping.sourceRows) assert.equal(addressText(addresses[n - start]), mapping.address);
    }
  }
  assert.equal(row - 2, 40755);
  assert.equal(floors, 3109);
  assert.equal(mappings, 37);
});

test('逐列重算 EPSG:3825 至 EPSG:3826，無座標合併', () => {
  execFileSync('python3', ['-I', '-c', `
import gzip, json, runpy, sys
from pathlib import Path
scripts, data = map(Path, sys.argv[1:])
load_module = runpy.run_path(str(scripts / "python-module.py"))["load_module"]
tm2 = load_module("tm2", scripts / "tm2.py")
for i in range(1, 7):
    raw = json.loads(gzip.decompress((data / "regions" / f"10016{i:02}0/input.json.gz").read_bytes()))
    original, converted = set(), set()
    for row in raw["addresses"]:
        xy = row["sourceX"], row["sourceY"]
        if not all(isinstance(s, str) and s for s in xy) or tm2.rezone(*xy) != (row["x"], row["y"]):
            raise ValueError(row["sourceRow"])
        original.add(xy)
        converted.add((row["x"], row["y"]))
    if len(original) != len(converted):
        raise ValueError(i)
`, path.resolve(__dirname, '../scripts'), root]);
});
