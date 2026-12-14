const { test } = require('node:test');
const assert = require('node:assert/strict');

function region(code, site) {
  return {
    region: { code, name: code },
    coordinateReferenceSystem: 'EPSG:3826',
    schoolCodes: [],
    positions: { '1_2': { registrations: { [site]: { flags: 0, addresses: { [site + '~1號']: 1 } } } } },
  };
}

test('合併同座標跨區登記保留門牌鍵、標示衝突且不更動原始包', async () => {
  const { combineSchoolRegions } = await import('../src/site/school-scope.js');
  const first = region('10020010', '1_2~東~1');
  const second = region('10020020', '1_2~西~2');
  const merged = combineSchoolRegions([first, second], first);
  assert.deepEqual(Object.keys(merged.positions), ['1_2']);
  assert.deepEqual(Object.keys(merged.positions['1_2'].registrations), ['1_2~東~1', '1_2~西~2']);
  for (const [key, registration] of Object.entries(merged.positions['1_2'].registrations)) {
    assert.equal(registration.flags, 2);
    assert.equal(registration.addresses[key + '~1號'], 1);
  }
  assert.equal(first.positions['1_2'].registrations['1_2~東~1'].flags, 0);
  assert.equal(second.positions['1_2'].registrations['1_2~西~2'].flags, 0);
  assert.equal(combineSchoolRegions([first, second], first), merged);
  assert.throws(() => combineSchoolRegions([first, first], first), /登記里鄰/);
  assert.throws(() => combineSchoolRegions([first, { ...second, coordinateReferenceSystem: 'EPSG:4326' }], first), /座標系統/);
});

test('跨區選項按校址與區碼穩定排序，單區及無學區無跨區選項', async () => {
  const { schoolScopeRegions } = await import('../src/site/school-scope.js');
  const coverage = { regions: ['a', 'b', 'c'].map(code => ({ code, name: code })) };
  const school = { regionCode: 'b' };
  const rows = ['c', 'a', 'b', 'a'].map(regionCode => ({ regionCode }));
  assert.deepEqual(schoolScopeRegions({ rows }, school, coverage).map(r => r.code), ['b', 'a', 'c']);
  assert.deepEqual(schoolScopeRegions({ rows: rows.slice(0, 1) }, school, coverage), []);
  assert.deepEqual(schoolScopeRegions(undefined, school, coverage), []);
});
