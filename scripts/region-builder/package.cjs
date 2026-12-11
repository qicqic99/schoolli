const { sha256, coordinateText, normalizeAddress } = require('./input.cjs');
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, ordered(value[k])]));
  return value;
}
function serialize(value) { return Buffer.from(JSON.stringify(ordered(value)) + '\n'); }
function packageRegion(input, { cityData, boundaries, rows }) {
  const positions = {}, registrations = {}, addresses = {}, villages = {};
  const villageByName = new Map(input.villages.map(v => [v.name, v]));
  const aliases = new Map(input.config.aliases.map(a => [a.from, a.to]));
  const registrationKeys = new Map();
  for (const row of rows) {
    const village = villageByName.get(aliases.get(row.village) ?? row.village);
    const position = `${coordinateText(row.x)}_${coordinateText(row.y)}`;
    const key = `${position}~${village.code}~${Number(row.neighborhood)}`;
    positions[position] = [Number(row.x), Number(row.y)];
    registrationKeys.set(`${village.name}:${Number(row.neighborhood)}:${Number(row.x)},${Number(row.y)}`, key);
    const text = normalizeAddress([row.street, row.locality, row.lane, row.alley, row.number].join(''));
    const addressKey = `${key}~${text}`;
    if (!addresses[addressKey]) addresses[addressKey] = { registration: key, text, recordCount: 0 };
    addresses[addressKey].recordCount++;
  }
  for (const g of cityData.groups) {
    const village = villageByName.get(g.name);
    const keys = g.sites.map(s => registrationKeys.get(`${g.name}:${s[2]}:${s[0]},${s[1]}`));
    for (const [i, s] of g.sites.entries()) {
      registrations[keys[i]] = { position: keys[i].split('~')[0], village: village.code, neighborhood: s[2], flags: s[3], nearest: s[5] === null ? null : keys[s[5]] };
    }
    for (const [i, cell] of g.cells) registrations[keys[i]].cell = cell;
    const polygons = boundaries[g.name];
    villages[village.code] = {
      code: village.code, name: village.name,
      geometry: polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons },
      box: g.box, edges: g.edges, labels: g.labels,
      neighborhoods: g.neis.map(number => {
        const sites = g.sites.filter(s => s[2] === number);
        return { number, records: sites.reduce((n, s) => n+s[4].length, 0), positions: new Set(sites.map(s => `${s[0]},${s[1]}`)).size, painted: !!g.labels[number] };
      }),
    };
  }
  const audit = {};
  for (const [name, bit] of [['outside', 1], ['conflicting', 2], ['differentNearest', 4], ['tiedNearest', 8]]) {
    const keys = Object.keys(registrations).filter(k => registrations[k].flags & bit).sort();
    audit[name] = { positions: new Set(keys.map(k => registrations[k].position)).size, registrations: keys };
  }
  const result = { formatVersion: 1, buildVersion: 'region-builder-v1', region: input.config.region, coordinateReferenceSystem: 'EPSG:3826', axes: ['easting', 'northing'], units: 'm', cellEncoding: { coordinates: 'offset_from_registration_position', units: 'centimeter', clipped: false }, neighborhoodSource: 'estimated', sources: input.sources, positions, registrations, addresses, villages, audit, stats: { ...cityData.stats, registrations: Object.keys(registrations).length, addressKeys: Object.keys(addresses).length } };
  // Keep the three keyed tables adjacent per location so repeated lossless keys compress locally.
  const nestedPositions = Object.fromEntries(Object.entries(positions).map(([key, coordinates]) => [key, { registrations: {} }]));
  for (const [key, registration] of Object.entries(registrations)) {
    nestedPositions[registration.position].registrations[key] = { flags: registration.flags, nearest: registration.nearest, ...(registration.cell ? {cell: registration.cell} : {}), addresses: {} };
  }
  for (const [key, address] of Object.entries(addresses)) {
    const registration = registrations[address.registration];
    nestedPositions[registration.position].registrations[address.registration].addresses[key] = address.recordCount;
  }
  delete result.registrations;
  delete result.addresses;
  result.positions = nestedPositions;
  return { ...result, generation: sha256(serialize(result)) };
}
module.exports = { packageRegion, serialize };
