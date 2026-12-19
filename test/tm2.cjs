const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const degrees = require('../scripts/projection.cjs');

// 參考值由 PROJ 9（pyproj 3.7.1）的 EPSG:4326 → EPSG:3825／EPSG:3826 算出，四捨五入到公釐。
const points = [
  ['馬公', '307808.704', '2607019.067', 103637.047, 2607637.062, 119.5663, 23.5655],
  ['七美', '293368.538', '2567157.593', 88642.007, 2567969.168, 119.4237, 23.206],
  ['金城', '180753.532', '2703049.011', -22109.265, 2705514.679, 118.3171, 24.4321],
  ['烏坵', '295629.246', '2764635.218', 93718.666, 2765451.186, 119.452, 24.989],
  ['南竿', '345145.115', '2894708.427', 145196.778, 2894782.754, 119.9517, 26.1608],
  ['東引', '398705.457', '2917951.103', 199103.905, 2917192.868, 120.49, 26.366],
  ['莒光', '344127.751', '2873561.727', 143855.138, 2873653.581, 119.94, 25.97],
  ['斗六', '407449.985', '2623948.579', 203502.727, 2623169.729, 120.544, 23.7117],
];
const script = `
import json, sys
sys.path.insert(0, sys.argv[1])
loader = __import__('python-module')
tm2 = loader.load_module('tm2', sys.argv[1] + '/tm2.py')
out = []
for name, x, y in json.loads(sys.argv[2]):
    out.append([name, *tm2.rezone(x, y), *tm2.rezone(*tm2.rezone(x, y), 121, 119)])
print(json.dumps(out, ensure_ascii=False))
`;
function rezoned() {
  const run = spawnSync(
    'python3',
    ['-I', '-c', script, path.resolve(__dirname, '../scripts'), JSON.stringify(points.map(([name, x, y]) => [name, x, y]))],
    { encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test('TM2 119 座標換成 EPSG:3826 後與 PROJ 相差不到 1 公釐，且可換回原值', () => {
  const results = rezoned();
  assert.equal(results.length, points.length);
  for (const [i, [name, x, y, backX, backY]] of results.entries()) {
    const [, sourceX, sourceY, expectedX, expectedY] = points[i];
    assert.match(x, /^-?\d+(\.\d{1,3})?$/, name);
    assert.match(y, /^-?\d+(\.\d{1,3})?$/, name);
    assert.ok(Math.abs(Number(x) - expectedX) <= 0.0011, `${name} x ${x}`);
    assert.ok(Math.abs(Number(y) - expectedY) <= 0.0011, `${name} y ${y}`);
    assert.ok(Math.abs(Number(backX) - Number(sourceX)) <= 0.0011, `${name} 換回 x ${backX}`);
    assert.ok(Math.abs(Number(backY) - Number(sourceY)) <= 0.0011, `${name} 換回 y ${backY}`);
  }
});

test('換算後的 EPSG:3826 座標經建置器的反投影回到原本的經緯度', () => {
  for (const [name, x, y] of rezoned()) {
    const [, , , , , longitude, latitude] = points.find((point) => point[0] === name);
    const [lon, lat] = degrees(Number(x), Number(y));
    // 2e-8 度約 2 公釐。金門在 121 分帶的橫座標為負值，仍須成立。
    assert.ok(Math.abs(lon - longitude) < 2e-8, `${name} 經度 ${lon}`);
    assert.ok(Math.abs(lat - latitude) < 2e-8, `${name} 緯度 ${lat}`);
  }
});
