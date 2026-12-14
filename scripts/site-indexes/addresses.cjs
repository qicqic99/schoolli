const { normalized } = require('../district-rules/address.cjs');
function buildAddressSearch(packages) {
  const entries = [];
  const excludedAddresses = [];
  const unnamed = [];
  for (const { data, input } of packages) {
    const counts = new Map();
    let unnamedRecords = 0;
    for (const [row, excluded] of [
      ...input.addresses.map((row) => [row, null]),
      ...(input.sourceExclusions?.records ?? []).map((record) => [record.fields, record]),
    ]) {
      // Some rural records carry only a named lane, or only a number under the village.
      // A named lane is searchable as a place name; a record with no name at all stays
      // out of the name index and is still reachable through its village and neighborhood.
      const kind = row.street.trim() ? 'street' : 'locality',
        name = normalized(
          kind === 'street' ? row.street : row.locality.trim() ? row.locality : row.lane,
        ).replaceAll('-', '之');
      if (!name) {
        if (!excluded) unnamedRecords++;
        continue;
      }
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
    if (unnamedRecords) unnamed.push({ regionCode: data.region.code, countyCode: data.region.countyCode, records: unnamedRecords });
  }
  entries.sort(
    (a, b) =>
      a.regionCode.localeCompare(b.regionCode) ||
      a.kind.localeCompare(b.kind) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  excludedAddresses.sort((a, b) => a.regionCode.localeCompare(b.regionCode) || a.address.localeCompare(b.address));
  unnamed.sort((a, b) => a.regionCode.localeCompare(b.regionCode));
  return { formatVersion: 1, entries, ...(excludedAddresses.length ? { excludedAddresses } : {}), ...(unnamed.length ? { unnamed } : {}) };
}
module.exports = { buildAddressSearch };
