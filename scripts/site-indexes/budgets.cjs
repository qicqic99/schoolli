const zlib = require('node:zlib');
const { serialize } = require('../region-builder/package.cjs');
const gzipBytes = (value) =>
  zlib.gzipSync(Buffer.isBuffer(value) ? value : serialize(value), { level: 9 })
    .length;
function measureBudgets(assets, coverage, packages, { measureNationalBudget = true } = {}) {
  const regions = packages.map((p) => ({
    regionCode: p.data.region.code,
    gzipBytes: gzipBytes(p.bytes),
    limitBytes: 1000000000,
  }));
  for (const region of regions)
    if (region.gzipBytes > region.limitBytes)
      throw new Error(`${region.regionCode}: region gzip budget exceeded`);
  const overviewAssets = {
    gzipBytes: [
      'coverage.json',
      'boundaries/counties.json',
      'boundaries/regions.json',
    ].reduce((n, name) => n + gzipBytes(assets[name]), 0),
    limitBytes: 500000,
    fullPageVerified: false,
  };
  if (overviewAssets.gzipBytes > overviewAssets.limitBytes)
    throw new Error('Overview assets exceed the 500 KB first-load budget');
  if (!measureNationalBudget) return { regions, overviewAssets, addressNational: null };
  const county = coverage.counties.find((c) => c.code === '10009');
  if (!county) {
    if (!coverage.counties.length || coverage.counties.some((c) => !c.code.startsWith('99')))
      throw new Error('Yunlin coverage is required to measure the national address budget');
    return { regions, overviewAssets, addressNational: null };
  }
  const counts = require('../../data/road-counts/counts.json');
  const yunlin = {
    formatVersion: 1,
    entries: assets['addresses.json'].entries.filter(
      (e) => e.countyCode === '10009',
    ),
  };
  const excludedAddresses = assets['addresses.json'].excludedAddresses?.filter(e => e.countyCode === '10009');
  if (excludedAddresses?.length) yunlin.excludedAddresses = excludedAddresses;
  const actualBytes = gzipBytes(yunlin),
    complete = county.collectedCount === county.regionCount;
  const estimatedNationalBytes = complete
    ? (actualBytes * counts.national) / counts.yunlin
    : null;
  if (complete && estimatedNationalBytes > 1000000)
    throw new Error('National address index projection exceeds 1 MB');
  return {
    regions,
    overviewAssets,
    addressNational: {
      status: complete ? 'measured' : 'requires-full-yunlin',
      collectedRegions: county.collectedCount,
      requiredRegions: county.regionCount,
      gzipBytes: actualBytes,
      estimatedNationalBytes,
      limitBytes: 1000000,
      ratio: {
        national: counts.national,
        yunlin: counts.yunlin,
        sourceSha256: counts.source.sha256,
      },
    },
  };
}
module.exports = { measureBudgets };
