const { normalized } = require('../district-rules/address.cjs');
function buildAddressSearch(packages) {
  const entries = [];
  const excludedAddresses = [];
  for (const { data, input } of packages) {
    const counts = new Map();
    for (const [row, excluded] of [
      ...input.addresses.map((row) => [row, null]),
      ...(input.sourceExclusions?.records ?? []).map((record) => [record.fields, record]),
    ]) {
      const kind = row.street.trim() ? 'street' : 'locality',
        name = normalized(
          kind === 'street' ? row.street : row.locality,
        ).replaceAll('-', '之');
      if (!name)
        throw new Error(
          `${data.region.code}: address has neither street nor locality`,
        );
      const key = kind + '/' + name;
      if (!counts.has(key))
        counts.set(key, {
          regionCode: data.region.code,
          countyCode: data.region.countyCode,
          kind,
          name,
          records: 0,
        });
      if (excluded) {
        counts.get(key).excludedRecords = (counts.get(key).excludedRecords || 0) + excluded.actualCount;
        excludedAddresses.push({ regionCode: data.region.code, countyCode: data.region.countyCode, ...excluded });
      } else counts.get(key).records++;
    }
    entries.push(...counts.values());
  }
  entries.sort(
    (a, b) =>
      a.regionCode.localeCompare(b.regionCode) ||
      a.kind.localeCompare(b.kind) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  excludedAddresses.sort((a, b) => a.regionCode.localeCompare(b.regionCode) || a.address.localeCompare(b.address));
  return { formatVersion: 1, entries, ...(excludedAddresses.length ? { excludedAddresses } : {}) };
}
module.exports = { buildAddressSearch };
