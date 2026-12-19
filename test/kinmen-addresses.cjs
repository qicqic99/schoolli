const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.KINMEN_DATA_ROOT || path.resolve(__dirname, '../data');

test('金門六鄉鎮保留原始列序、鄰別、地名與每筆 119 分帶座標', () => {
  const coords = [];
  const names = new Map();
  const mappings = [];
  for (const [i, count] of [9558, 4575, 8181, 8850, 1997, 8].entries()) {
    const code = '090200' + (i + 1) + '0';
    const dir = path.join(root, 'regions', code);
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    assert.deepEqual(raw.config, config);
    assert.equal(raw.sources.addresses.sha256, 'a037a9198a49ccd144283bcce0e80840f9dcfa9e9c231051df186870d622349e');
    assert.equal(sources.addresses.coordinateReferenceSystem, 'EPSG:3825');
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    const input = applySourceExceptions(raw);
    assert.equal(input.villages.length, [8, 8, 8, 6, 5, 2][i]);
    assert.equal(input.addresses.length, count);
    const units = new Set();
    for (const a of input.addresses) {
      assert.equal(a.sourceRow, coords.length + 1);
      assert.equal(a.regionCode, code.slice(0, -1));
      assert.equal(a.countyCode, '09020');
      assert.match(a.sourceX, /^\d+(\.\d+)?$/);
      assert.match(a.sourceY, /^\d+(\.\d+)?$/);
      coords.push([a.sourceX, a.sourceY, a.x, a.y]);
      units.add(a.village + '/' + Number(a.neighborhood));
      names.set(a.locality, (names.get(a.locality) || 0) + 1);
    }
    assert.equal(units.size, [222, 141, 186, 151, 97, 2][i]);
    for (const m of config.schoolAddressMappings || []) {
      const a = input.addresses.find(r => r.sourceRow === m.sourceRows[0]);
      assert.equal(a.street + a.locality + a.lane + a.alley + a.number, m.address);
      mappings.push(m.schoolCode);
    }
  }
  assert.deepEqual(mappings.sort(), ['714504', '714605', '714607', '714608', '714610', '714611']);
  assert.deepEqual(['仁愛新邨', '忠孝新邨', '后壠', '双口', '峯上', '後峯'].map(n => names.get(n)),
    [220, 145, 139, 72, 61, 6]);
  execFileSync('python3', ['-I', '-c', `
import json, runpy, sys
from pathlib import Path
scripts = Path(sys.argv[1])
load = runpy.run_path(str(scripts / "python-module.py"))["load_module"]
tm2 = load("tm2", scripts / "tm2.py")
for i, (sx, sy, x, y) in enumerate(json.load(sys.stdin), 1):
    if tm2.rezone(sx, sy) != (x, y):
        raise ValueError(i)
`, path.resolve(__dirname, '../scripts')], { input: JSON.stringify(coords) });
});
