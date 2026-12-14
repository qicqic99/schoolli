const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const data = process.env.HSINCHU_DATA_ROOT || path.resolve(__dirname, '../data');
for (const [code, records, villages, units, localities, sha] of [
  ['10018010', 108172, 53, 1024, 711, '623b56ce1653c9f3b2050283b06d65b426a10aecf9be0e0f385eeedaa9a57d9c'],
  ['10018020', 68177, 45, 788, 207, 'cc31e8926a75e8dd2d37c78fbeb78047037ef0b81c3eb6cb60aa3e68e830c426'],
  ['10018030', 34047, 24, 375, 341, 'bc970c80b381d300eaab96bf66b7c99226b9576d03963dda55c08bc021ee57be'],
]) {
  test(code + ' 保留合成地址、原始列號與登記里鄰', () => {
    const dir = path.join(data, 'regions', code);
    const input = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(input.config, config);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(input.sources.addresses.sha256, sha);
    for (const [key, { cacheDirectory, ...source }] of Object.entries(sources))
      assert.deepEqual(input.sources[key], source);
    const collected = applySourceExceptions(input);
    assert.equal(input.addresses.length, records);
    assert.equal(collected.addresses.length, records);
    assert.equal(collected.villages.length, villages);
    const names = new Set(collected.villages.map(v => v.name));
    const registered = new Set();
    let aliases = 0, localityCount = 0;
    for (const [i, row] of input.addresses.entries()) {
      assert.equal(row.countyCode, '10018');
      assert.equal(row.regionCode + '0', code);
      assert.equal(row.sourceRow, i + 2);
      assert.equal(row.street + row.locality + row.lane + row.alley + row.number, row.sourceAddress);
      if (row.locality) localityCount++;
      const alias = config.aliases.find(a => a.from === row.village);
      if (alias) aliases++;
      const name = alias?.to ?? row.village;
      assert.ok(names.has(name));
      registered.add(name + '/' + row.neighborhood);
    }
    assert.equal(aliases, code === '10018030' ? 1896 : 0);
    assert.equal(registered.size, units);
    assert.equal(localityCount, localities);
  });
}

test('合成地址保留院名、地名、樓層及多重之號，遇未核對格式停止', () => {
  const result = spawnSync('python3', ['-I', '-c', `
import runpy, sys
split = runpy.run_path(sys.argv[1])['split_address']
assert split('光復路二段清大東院９０號四樓') == dict(street='光復路二段', locality='清大東院', lane='', alley='', number='９０號四樓')
assert split('美之城２３６巷１２弄２８號')['locality'] == '美之城'
assert split('延平路一段２１４巷３４弄１０之９之１號')['number'] == '１０之９之１號'
for invalid in ['未知地名１號', '三民路', '三民路２巷']:
    try:
        split(invalid)
    except ValueError:
        continue
    raise AssertionError(invalid)
`, path.join(__dirname, '../scripts/extract-hsinchu-addresses.py')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
