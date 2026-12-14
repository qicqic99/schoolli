const test = require('node:test');
const assert = require('node:assert/strict');
const {
  campusFixture,
  reviewedSchoolFixture,
} = require('./fixtures/campus-review.cjs');
const { applyCampusReviews } = require('../scripts/site-indexes/campuses.cjs');
test('shared school registry has a verified main site and two independent branches', () => {
  const school = reviewedSchoolFixture();
  const [main, east, west] = school.campuses;
  assert.deepEqual(main.site, school.site);
  assert.equal(main.siteStatus.status, 'resolved');
  assert.notEqual(main.site.positionKey, east.site.positionKey);
  assert.deepEqual(
    main.containingVillages.map((v) => v.name),
    ['合成里'],
  );
  assert.equal(west.site, null);
  assert.equal(west.reviewStatus, 'pending');
});
for (const [name, change] of Object.entries({
  'unrelated address': (f) => (f.reviews[0].address = '完全無關的地址9號'),
  'other school key': (f) =>
    (f.reviews[0].expected.addressKeys = f.reviews[1].expected.addressKeys),
  'invalid region': (f) => (f.reviews[0].regionCode = 'invalid-region'),
  'invalid date': (f) => (f.reviews[0].evidence[0].date = '2026-02-30'),
  'lost same-position registration': (f) => {
    const original = f.reviews[0].expected.addressKeys[0],
      key = original.replace('~1~', '~2~');
    f.packages[0].data.positions[original.split('~')[0]].registrations[
      key.split('~').slice(0, 3).join('~')
    ] = { addresses: { [key]: 1 } };
  },
  'stale source': (f) => (f.reviews[0].expected.addressSha256 = '0'.repeat(64)),
  'stale directory match': (f) =>
    (f.reviews[0].expected.matchedAddressKeys = ['old']),
  'unknown key': (f) => (f.reviews[0].expected.addressKeys = ['missing']),
  'pending movement': (f) => (f.reviews[0].reviewStatus = 'pending'),
  'duplicate campus': (f) => f.reviews.push(f.reviews[0]),
  'bad projection': (f) =>
    (f.packages[0].data.coordinateReferenceSystem = 'EPSG:4326'),
  'unknown status': (f) => (f.reviews[0].reviewStatus = 'approved'),
  'empty point address': (f) => (f.reviews[0].address = ''),
  'missing branch identity': (f) => (f.reviews[0].id = 'different'),
  'unapproved directory movement': (f) =>
    f.baseline.push({
      school: '990001/primary',
      regionCode: '99000010',
      addressKeys: ['old'],
    }),
}))
  test('rejects ' + name, () => {
    const f = campusFixture();
    change(f);
    assert.throws(() =>
      applyCampusReviews(f.registry, f.packages, f.reviews, f.baseline),
    );
  });
test('a partial build accepts reviews owned by other regions', () => {
  const f = campusFixture();
  f.reviews.push({
    ...f.reviews[0],
    schoolCode: '888888',
    regionCode: '88000010',
  });
  assert.equal(
    applyCampusReviews(f.registry, f.packages, f.reviews, f.baseline).rows
      .length,
    3,
  );
});
test('same coordinate with revised registrations is not a movement', () => {
  const f = campusFixture(),
    school = f.registry.schools[0];
  const key = f.reviews[0].expected.addressKeys[0],
    before = key.replace('~1~', '~2~');
  f.baseline.push({
    school: school.code + '/' + school.level,
    regionCode: school.regionCode,
    addressKeys: [before],
    approvedAddressKeys: [],
  });
  assert.equal(
    applyCampusReviews(f.registry, f.packages, f.reviews, f.baseline).changes[0]
      .type,
    'registration-change',
  );
});
test('a hidden matched site keeps the original doorplate row for review', () => {
  const f = campusFixture();
  const school = f.registry.schools[0];
  school.site = reviewedSchoolFixture().site;
  school.siteStatus = { status: 'resolved', label: '校址已對應' };
  const main = f.reviews[0];
  main.reviewStatus = 'pending';
  main.expected.matchedAddressKeys = main.expected.addressKeys;
  main.expected.addressKeys = [];
  const { rows } = applyCampusReviews(f.registry, f.packages, f.reviews, f.baseline);
  assert.equal(rows[0].site, null);
  assert.deepEqual(rows[0].addressRows.map((row) => row.key), main.expected.matchedAddressKeys);
});
