const path = require('node:path');
const { loadInput } = require('./input.cjs');
const { validateGeometry } = require('./validate.cjs');

// Explicit opt-in: a missing snapshot in an official county must fail the build.
const counties = new Set(['63000']);
const indexes = new Map();
const snapshots = new Map();
function officialSnapshot(input, inputPath) {
  const { countyCode } = input.config.region;
  if (!counties.has(countyCode)) return null;
  // Structured region inputs belong to the data root adjacent to their regions directory.
  // Callers that supply in-memory inputs or standalone fixtures keep the repository default.
  const regionsDirectory = inputPath && path.dirname(path.dirname(path.resolve(inputPath)));
  const dataRoot = regionsDirectory && path.basename(regionsDirectory) === 'regions'
    ? path.dirname(regionsDirectory)
    : path.join(__dirname, '../../data');
  const snapshotPath = path.join(dataRoot, 'official-neighborhoods', countyCode, 'input.json.gz');
  if (!snapshots.has(snapshotPath)) {
    let snapshot;
    try {
      snapshot = loadInput(snapshotPath);
    } catch (error) {
      throw new Error(`無法載入官方鄰界快照 ${snapshotPath}: ${error.message}`, { cause: error });
    }
    if (snapshot.countyCode !== countyCode) throw new Error('官方鄰界縣市不符');
    snapshots.set(snapshotPath, snapshot);
  }
  const snapshot = snapshots.get(snapshotPath);
  if (snapshot.villageSha256 !== input.sources.villages.sha256)
    throw new Error(`官方鄰界對照里界版本不符: ${snapshotPath}`);
  return snapshot;
}
async function loadOfficial(input, inputPath) {
  const snapshot = officialSnapshot(input, inputPath);
  if (!snapshot) return null;
  if (!indexes.has(snapshot)) indexes.set(snapshot, indexOfficial(snapshot));
  return indexes.get(snapshot);
}

// Index the entire county, including units across district borders.
async function indexOfficial(snapshot) {
  const { units, overlaps, countyCode, source } = snapshot;
  if (snapshot.formatVersion !== 1 || snapshot.coordinateReferenceSystem !== 'EPSG:3826' ||
      !source?.agency || !source.date || !units?.length || !Array.isArray(overlaps))
    throw new Error('官方鄰界快照格式不符');
  const [{ default: Reader }, { default: Tree }, { default: Locator }, { default: Coordinate }, { default: Envelope }] =
    await Promise.all([
      import('jsts/org/locationtech/jts/io/GeoJSONReader.js'),
      import('jsts/org/locationtech/jts/index/strtree/STRtree.js'),
      import('jsts/org/locationtech/jts/algorithm/locate/IndexedPointInAreaLocator.js'),
      import('jsts/org/locationtech/jts/geom/Coordinate.js'),
      import('jsts/org/locationtech/jts/geom/Envelope.js'),
    ]);
  const tree = new Tree(), reader = new Reader(), official = new Set();
  await validateGeometry([...units, ...overlaps]);
  for (const unit of units) {
    const { villageCode, numbers, label } = unit;
    if (!/^\d{11}$/.test(villageCode) || !villageCode.startsWith(countyCode) ||
        !numbers.length || !numbers.every(n => Number.isSafeInteger(n) && n > 0) ||
        label.length !== 2 || !label.every(Number.isFinite))
      throw new Error('官方鄰界單位格式不符');
    for (const n of numbers) {
      const key = villageCode + '/' + n;
      if (official.has(key)) throw new Error('重複官方鄰 ' + key);
      official.add(key);
    }
    const geometry = reader.read(unit.geometry);
    tree.insert(geometry.getEnvelopeInternal(), { unit, locator: new Locator(geometry) });
  }
  function covering(position) {
    const point = new Coordinate(...position.split('_').map(Number));
    return tree.query(new Envelope(point)).toArray()
      .filter(({ locator }) => locator.locate(point) !== 2) // JTS EXTERIOR
      .map(({ unit }) => unit);
  }
  return { snapshot, official, covering };
}

// Mutate only the unpublished package. Never change the keys used by school decisions.
function applyOfficial(data, { snapshot, official, covering }) {
  const { villages, audit, stats } = data;
  const code = data.region.code;
  data.neighborhoodSource = 'official';
  data.sources = { ...data.sources, neighborhoods: snapshot.source };
  delete data.cellEncoding;
  const registered = new Set();
  audit.noOfficial = [];
  audit.noAddresses = [];
  audit.overlaps = snapshot.overlaps.filter(o => o.regionCode === code);
  for (const v of Object.values(villages)) {
    v.officialUnits = [];
    v.labels = {};
    for (const n of v.neighborhoods) {
      const key = v.code + '/' + n.number;
      registered.add(key);
      n.painted = official.has(key);
      if (!n.painted) audit.noOfficial.push(key);
    }
  }
  for (const unit of snapshot.units) {
    if (!unit.villageCode.startsWith(code)) continue;
    const v = villages[unit.villageCode];
    if (!v) throw new Error('官方鄰界找不到里 ' + unit.villageCode);
    v.officialUnits.push(unit);
    for (const n of unit.numbers) {
      const key = v.code + '/' + n;
      if (!registered.has(key)) audit.noAddresses.push(key);
    }
  }
  const flags = [[16, 'mismatch'], [32, 'uncovered'], [64, 'missingBoundary']];
  for (const [, name] of flags) audit[name] = { positions: 0, records: 0, registrations: [] };
  for (const [position, group] of Object.entries(data.positions)) {
    const hits = covering(position);
    let seen = 0;
    for (const [key, r] of Object.entries(group.registrations)) {
      delete r.cell;
      delete r.edges;
      const [, village, n] = key.split('~');
      if (!official.has(village + '/' + n)) r.flags |= 64;
      if (!hits.length) r.flags |= 32;
      else if (!hits.some(u => u.villageCode === village && u.numbers.includes(+n))) {
        r.flags |= 16;
        r.officialAtPoint = hits.map(u => u.villageCode + ':' + u.numbers.join(',')).sort();
      }
      for (const [bit, name] of flags) if (r.flags & bit) {
        const list = audit[name];
        if (!(seen & bit)) list.positions++;
        seen |= bit;
        list.registrations.push(key);
        list.records += Object.values(r.addresses).reduce((sum, count) => sum + count, 0);
      }
    }
  }
  for (const [, name] of flags) audit[name].registrations.sort();
  audit.noAddresses.sort();
  audit.noOfficial.sort();
  const units = Object.values(villages).flatMap(v => v.officialUnits);
  stats.paintN = registered.size - audit.noOfficial.length;
  stats.official = {
    units: units.length, combined: units.filter(u => u.numbers.length > 1).length,
    noOfficial: audit.noOfficial.length, noAddresses: audit.noAddresses.length,
    mismatchPositions: audit.mismatch.positions, mismatchRecords: audit.mismatch.records,
    overlapArea: audit.overlaps.reduce((sum, o) => sum + o.area, 0),
  };
}
module.exports = { officialSnapshot, loadOfficial, indexOfficial, applyOfficial };
