// County index rows identify the published territory, including neighborhoods
// without a doorplate. A campus in another town needs no extra region package.
export function schoolScopeRegions(district, school, coverage) {
  const codes = [...new Set(district?.rows.map(row => row.regionCode) || [])];
  if (codes.length < 2) return [];
  codes.sort((a, b) => Number(b === school.regionCode) - Number(a === school.regionCode) || a.localeCompare(b));
  return codes.map(code => coverage.regions.find(region => region.code === code) || { code, name: code });
}

function appendUnique(target, entries, label) {
  for (const [key, value] of Object.entries(entries || {})) {
    if (Object.hasOwn(target, key)) throw new Error(`跨區學區資料重複：${label} ${key}`);
    target[key] = value;
  }
}

// The map consumes EPSG:3826 coordinates directly. Keep the originating
// registration/address keys so existing links and per-address decisions work.
let previousView;
export function combineSchoolRegions(packages, entry) {
  if (previousView?.entry === entry && packages.length === previousView.packages.length
    && packages.every((data, i) => data === previousView.packages[i])) return previousView.data;
  if (packages.length === 1) return packages[0];
  const positions = {}, villages = {}, districts = {}, addressDistricts = {};
  for (const data of packages) {
    if (data.coordinateReferenceSystem !== 'EPSG:3826') throw new Error(`${data.region.name}的學區地圖座標系統不相容`);
    appendUnique(villages, data.villages, '村里');
    appendUnique(districts, data.districts, '里鄰');
    appendUnique(addressDistricts, data.addressDistricts, '門牌');
    for (const [key, position] of Object.entries(data.positions)) {
      if (!Object.hasOwn(positions, key)) {
        positions[key] = position;
        continue;
      }
      const registrations = { ...positions[key].registrations };
      appendUnique(registrations, position.registrations, '登記里鄰');
      for (const [site, registration] of Object.entries(registrations))
        registrations[site] = { ...registration, flags: registration.flags | 2 };
      positions[key] = { ...position, registrations };
    }
  }
  const data = {
    ...entry, positions, villages, districts, addressDistricts,
    ...(entry.neighborhoodSource === 'official' ? { audit: { overlaps: packages.flatMap(p => p.audit.overlaps) } } : {}),
    schoolCodes: [...new Set(packages.flatMap(data => data.schoolCodes))],
    unmappedLocalities: packages.flatMap(data => data.unmappedLocalities || []),
    sourceExclusions: { records: packages.flatMap(data => data.sourceExclusions?.records || []) },
  };
  previousView = { entry, packages, data };
  return data;
}
