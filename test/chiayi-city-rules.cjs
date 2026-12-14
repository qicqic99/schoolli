const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadRules } = require('../scripts/district-rules/build.cjs');
const { buildDistricts } = require('../scripts/district-rules/decisions.cjs');
const { loadInput } = require('../scripts/region-builder/input.cjs');

const root = path.resolve(__dirname, '..');
const rules = loadRules(path.join(root, 'data/district-rules/chiayi-city-115/rules.json'));
const districts = {};
for (const region of rules.announcement.regions) {
  const input = loadInput(path.join(root, 'data/regions', region, 'input.json.gz'));
  const built = buildDistricts(input, rules);
  for (const village of input.villages) {
    for (const [unit, district] of Object.entries(built.districts)) {
      if (unit.startsWith(village.code + '/'))
        districts[village.name + '/' + unit.split('/')[1]] = district;
    }
  }
}

test('朝陽里一鄰依學生性別保留各自的朝陽街兩側', () => {
  const district = districts['朝陽里/1'].junior;
  assert.equal(district.kind, 'byStudent');
  for (const branch of district.branches) {
    assert.equal(branch.result.kind, 'pending');
    const sides = Object.fromEntries(branch.result.branches.map((b) => [b.condition.text, b.result.schools]));
    assert.deepEqual(sides['朝陽街以南'], ['203504']);
    assert.deepEqual(sides['朝陽街以北'], [branch.condition.gender === 'male' ? '203507' : '203503']);
  }
});

test('頂寮里特定巷共同學區保留宣信通知與興安校舍容量限制', () => {
  for (const [unit, lane] of [[5, 365], [6, 547]]) {
    const district = districts['頂寮里/' + unit].primary;
    const shared = district.branches.find((b) => b.result.kind === 'free');
    assert.deepEqual(shared.result.schools, ['203605', '203615']);
    assert.equal(shared.condition.from, lane);
    assert.equal(shared.condition.to, lane);
    assert.ok(shared.result.sources.some((s) => s.sourceText.includes('可容納額度內')));
    assert.deepEqual(district.branches.find((b) => b.condition.kind === 'otherwise').result.schools, ['203605']);
  }
});

test('美源里14鄰按大業的四種門牌條件與民生其餘範圍，9鄰其餘門牌待核對', () => {
  const district = districts['美源里/14'].junior;
  assert.equal(district.kind, 'byAddress');
  assert.deepEqual(district.branches.filter((b) => b.condition.kind === 'range').map((b) => [
    b.condition.street, b.condition.lane, b.condition.from, b.condition.to,
  ]).sort(), [
    ['民生南路', '', 188, 208], ['興業西路', '', 1, 11],
    ['興業西路', '', 15, 43], ['興業西路', '13巷', 1, 6],
  ].sort());
  const fallback = (d) => d.branches.find((b) => b.condition.kind === 'otherwise').result;
  assert.deepEqual(fallback(district).schools, ['203505']);
  assert.equal(fallback(districts['美源里/9'].junior).kind, 'pending');
});

test('福安里12鄰三種公告道路方位均待核對', () => {
  const district = districts['福安里/12'].primary;
  assert.equal(district.kind, 'pending');
  assert.deepEqual(district.branches.map((b) => b.condition.text).sort(),
    ['北港路以西', '北港路以東、興達路以北', '興達路以南'].sort());
});

test('北新里保留歷史附註、115學區與有單筆門牌的漏列鄰', () => {
  assert.deepEqual(districts['北新里/1'].junior.schools, ['203508']);
  assert.ok(rules.entries.find((e) => e.schoolCode === '203502').notes.every(
    (n) => n.tags.includes('歷史說明') && n.sourceText.includes('100至102學年度')));
  assert.deepEqual(districts['北新里/13'].primary.schools, []);
  assert.equal(districts['北新里/13'].primary.announcementGap.id, 'beixin-primary-115-n13');
});
