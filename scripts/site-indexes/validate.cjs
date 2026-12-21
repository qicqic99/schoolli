const { serialize } = require('../region-builder/package.cjs');
const { buildAddressIndex } = require('../district-rules/address-index.cjs');
function validatePackageInput(data, input, inputPath) {
  const code = data.region.code;
  const official = require('../region-builder/official.cjs').officialSnapshot(input, inputPath);
  const sources = official ? { ...input.sources, neighborhoods: official.source } : input.sources;
  if (!serialize(data.sourceExclusions ?? null).equals(serialize(input.sourceExclusions ?? null)))
    throw new Error(`${code}: input source exclusions differ from package`);
  if (
    !serialize(data.region).equals(serialize(input.config.region)) ||
    !serialize(data.sources).equals(serialize(sources)) ||
    (official && data.neighborhoodSource !== 'official')
  )
    throw new Error(`${code}: package/input region or source mismatch`);
  const counts = new Map();
  for (const rows of buildAddressIndex(input).rowsByUnit.values())
    for (const row of rows) counts.set(row.key, (counts.get(row.key) || 0) + 1);
  let found = 0;
  for (const position of Object.values(data.positions))
    for (const registration of Object.values(position.registrations))
      for (const [key, count] of Object.entries(registration.addresses)) {
        if (counts.get(key) !== count)
          throw new Error(
            `${code}: input address differs from package: ${key}`,
          );
        found++;
      }
  if (found !== counts.size)
    throw new Error(`${code}: input address key count differs from package`);
}
function validateAdministration(administration, allowSynthetic) {
  if (administration.formatVersion !== 1)
    throw new Error('administration formatVersion must be 1');
  for (const [key, length] of [
    ['counties', 5],
    ['regions', 8],
    ['villages', 11],
  ]) {
    const codes = new Set();
    for (const item of administration[key]) {
      if (codes.has(item.code))
        throw new Error(`duplicate administrative ${key} code ${item.code}`);
      if (
        !new RegExp(
          key === 'villages' ? '^\\d{8}[0-9A-Z]{3}$' : `^\\d{${length}}$`,
        ).test(item.code) ||
        typeof item.name !== 'string' ||
        (key !== 'villages' && !item.name)
      )
        throw new Error(`invalid administrative ${key} code/name ${item.code}`);
      if (item.code.startsWith('99') && !allowSynthetic)
        throw new Error(
          `${item.code}: synthetic administration is only allowed in test builds`,
        );
      codes.add(item.code);
    }
    administration[key].sort((a, b) => a.code.localeCompare(b.code));
  }
  const counties = new Set(administration.counties.map((c) => c.code)),
    regions = new Map(administration.regions.map((r) => [r.code, r]));
  for (const region of regions.values())
    if (!counties.has(region.countyCode))
      throw new Error(`${region.code}: unknown county ${region.countyCode}`);
  for (const village of administration.villages)
    if (regions.get(village.regionCode)?.countyCode !== village.countyCode)
      throw new Error(
        `${village.code}: inconsistent administrative region ${village.regionCode}`,
      );
}
function validatePackageRules(data, input, rules) {
  const { buildRules } = require('../district-rules/build.cjs');
  const ref = data.rules[0];
  const rule = rules.find(
    (rule) =>
      rule.announcement.id === ref.announcementId &&
      rule.announcement.sha256 === ref.sourceSha256,
  );
  if (data.rules.length !== 1 || !rule)
    throw new Error(
      `${data.region.code}: rules for package announcement ${ref.announcementId} are missing or incompatible`,
    );
  if (buildRules(input, data, rule).region.generation !== data.generation)
    throw new Error(
      `${data.region.code}: local rules do not match package; rebuild the region`,
    );
}
module.exports = {
  validatePackageInput,
  validateAdministration,
  validatePackageRules,
};
