const { normalized } = require('../district-rules/address.cjs');
function buildAddressSearch(packages) {
  const entries = [];
  for (const { data, input } of packages) {
    const counts = new Map();
    for (const row of input.addresses) {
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
      counts.get(key).records++;
    }
    entries.push(...counts.values());
  }
  entries.sort(
    (a, b) =>
      a.regionCode.localeCompare(b.regionCode) ||
      a.kind.localeCompare(b.kind) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { formatVersion: 1, entries };
}
module.exports = { buildAddressSearch };
