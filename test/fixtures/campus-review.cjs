// Shared by evidence import and school card tests. Each invocation returns fresh objects.
const {
  applyCampusReviews,
  campusId,
} = require('../../scripts/site-indexes/campuses.cjs');
function campusFixture() {
  const source = {
    id: 'synthetic',
    version: 'fixture',
    date: '2026-12-13',
    url: 'https://example.invalid/school',
    sha256: 'a'.repeat(64),
  };
  const code = '99000010001',
    regionCode = '99000010';
  const school = {
    code: '990001',
    level: 'primary',
    name: '合成國小',
    shortName: '合成國小',
    regionCode,
    countyCode: '99000',
    countyName: '合成縣',
    regionName: '甲區',
    directorySource: 'synthetic',
    branchNames: ['東分校', '西分校'],
    address: '合成縣甲區合成路１號',
    site: null,
    siteStatus: {
      status: 'unmatched',
      label: '校址未對應',
      reason: '找不到相符門牌',
    },
    completeness: { status: 'complete', label: '完整', reasons: [] },
  };
  const positions = {};
  const keys = ['250000_2600000', '250020_2600030'].map((position, index) => {
    const registration = position + '~' + code + '~1',
      key = registration + '~合成路' + (index + 1) + '號';
    positions[position] = {
      registrations: { [registration]: { addresses: { [key]: 1 } } },
    };
    return key;
  });
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [120.9, 23],
        [121.1, 23],
        [121.1, 24],
        [120.9, 24],
        [120.9, 23],
      ],
    ],
  };
  const packages = [
    {
      input: {
        config: { aliases: [] },
        addresses: keys.map((k, i) => ({
          sourceRow: i + 1,
          village: '合成里',
          neighborhood: '1',
          street: '合成路',
          locality: '',
          lane: '',
          alley: '',
          number: i + 1 + '號',
          x: k.split('_')[0],
          y: k.split('_')[1].split('~')[0],
        })),
        villages: [{ code, regionCode, name: '合成里', geometry }],
      },
      data: {
        coordinateReferenceSystem: 'EPSG:3826',
        units: 'm',
        axes: ['easting', 'northing'],
        region: { code: regionCode, name: '甲區' },
        positions,
        villages: { [code]: { name: '合成里' } },
        sources: { addresses: source, villages: source },
      },
    },
  ];
  const registry = { schools: [school], sources: { directories: [source] } };
  const reviews = ['本校', '東分校'].map((name, i) => ({
    schoolCode: school.code,
    level: school.level,
    id: i ? campusId(name) : 'main',
    regionCode,
    name,
    address: '合成縣甲區合成路' + (i + 1) + '號',
    reviewStatus: 'verified',
    reason: '校方資料與唯一登記門牌相符',
    expected: {
      directoryAddress: school.address,
      directorySha256: source.sha256,
      addressSha256: source.sha256,
      villageSha256: source.sha256,
      addressKeys: [keys[i]],
      matchedAddressKeys: [],
    },
    evidence: [
      {
        url: source.url,
        date: source.date,
        quote: name + ' 合成路' + (i + 1) + '號',
      },
    ],
  }));
  return { registry, packages, reviews, baseline: [] };
}
function reviewedSchoolFixture() {
  const { registry, packages, reviews, baseline } = campusFixture();
  applyCampusReviews(registry, packages, reviews, baseline);
  return registry.schools[0];
}
module.exports = { campusFixture, reviewedSchoolFixture };
