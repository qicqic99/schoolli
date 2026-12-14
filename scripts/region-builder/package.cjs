const { sha256 } = require('./input.cjs');
const { addressKey } = require('./keys.cjs');
const { geometryOf } = require('./geometry.cjs');
const { AUDIT_FLAGS } = require('./flags.cjs');
function ordered(value) {
  if (typeof value === 'number' && !Number.isFinite(value))
    throw new Error('Serialization rejects non-finite computed coordinates');
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, ordered(value[k])]),
    );
  return value;
}
function serialize(value) {
  return Buffer.from(JSON.stringify(ordered(value)) + '\n');
}
function packageRegion(input, { groups, stats, aliases }, official) {
  const positions = {},
    villages = {};
  const registrations = new Map();
  const villageByName = new Map(
    input.villages.map((village) => [village.name, village]),
  );
  let addressKeys = 0;
  for (const group of groups) {
    for (const registration of group.registrations) {
      const { position, key, flags, nearest, cell } = registration;
      positions[position] ??= { registrations: {} };
      const addresses = {};
      for (const text of registration.addresses) {
        const key = addressKey(registration.key, text);
        if (!addresses[key]) {
          addresses[key] = 0;
          addressKeys++;
        }
        addresses[key]++;
      }
      positions[position].registrations[key] = {
        flags,
        nearest: nearest?.key ?? null,
        ...(cell ? { cell } : {}),
        addresses,
      };
      registrations.set(key, registration);
    }
    for (const edge of group.edges) {
      const registration =
        positions[edge.from.position].registrations[edge.from.key];
      (registration.edges ??= []).push([edge.to.key, ...edge.coordinates]);
    }
    const village = villageByName.get(group.name);
    villages[village.code] = {
      code: village.code,
      name: village.name,
      geometry: geometryOf(group.polygons),
      box: group.box,
      labels: group.labels,
      neighborhoods: group.neis.map((number) => {
        const registrations = group.registrations.filter(
          (r) => r.neighborhood === number,
        );
        return {
          number,
          records: registrations.reduce(
            (n, registration) => n + registration.addresses.length,
            0,
          ),
          positions: new Set(
            registrations.map((registration) => registration.position),
          ).size,
          painted: !!group.labels[number],
        };
      }),
    };
  }
  const audit = {};
  for (const [name, bit] of AUDIT_FLAGS) {
    const keys = [...registrations.keys()]
      .filter((key) => registrations.get(key).flags & bit)
      .sort();
    audit[name] = {
      positions: new Set(keys.map((key) => registrations.get(key).position))
        .size,
      registrations: keys,
    };
  }
  const result = {
    formatVersion: 2,
    buildVersion: 'region-builder-v2',
    // A null table explicitly identifies geometry-only builds under format v2.
    districts: null,
    region: input.config.region,
    coordinateReferenceSystem: 'EPSG:3826',
    axes: ['easting', 'northing'],
    units: 'm',
    cellEncoding: {
      coordinates: 'offset_from_registration_position',
      units: 'centimeter',
      clipped: false,
    },
    neighborhoodSource: 'estimated',
    sources: input.sources,
    // Keep keyed tables adjacent per location so lossless keys compress locally.
    positions,
    villages,
    audit,
    stats: { ...stats, registrations: registrations.size, addressKeys },
    aliases,
    ...(input.sourceExclusions ? { sourceExclusions: input.sourceExclusions } : {}),
  };
  if (official) require('./official.cjs').applyOfficial(result, official);
  return { ...result, generation: sha256(serialize(result)) };
}
module.exports = { packageRegion, serialize };
