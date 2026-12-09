const { signedArea } = require('./geometry.cjs');

function compareText(a, b) {
  const left = Array.from(a, c => c.codePointAt(0)), right = Array.from(b, c => c.codePointAt(0));
  for (let i = 0; i < Math.min(left.length, right.length); i++) if (left[i] !== right[i]) return left[i] - right[i];
  return left.length - right.length;
}
function compareCoordinates(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareCoordinates(a[i], b[i]);
    if (order) return order;
  }
  return a.length - b.length;
}
function canonicalRing(input, exterior) {
  if (!Array.isArray(input) || input.length < 4 || input.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) throw new Error('GeoJSON 環必須包含至少四個有限二維位置');
  if (compareCoordinates(input[0], input.at(-1))) throw new Error('GeoJSON 環未閉合');
  const ring = input.slice(0, -1).map(point => [...point]);
  if ((signedArea(input) > 0) !== exterior) ring.reverse();
  let first = 0;
  for (let i = 1; i < ring.length; i++) {
    for (let j = 0; j < ring.length; j++) {
      const order = compareCoordinates(ring[(i + j) % ring.length], ring[(first + j) % ring.length]);
      if (order < 0) first = i;
      if (order) break;
    }
  }
  const result = [...ring.slice(first), ...ring.slice(0, first)];
  return [...result, result[0]];
}
function canonicalGeometry(geometry) {
  const input = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const polygons = input.map(polygon => [canonicalRing(polygon[0], true), ...polygon.slice(1).map(ring => canonicalRing(ring, false)).sort(compareCoordinates)]).sort(compareCoordinates);
  return polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons };
}
function compareKey(a, b) {
  return compareText(a.village, b.village) || (a.neighborhood ?? 0) - (b.neighborhood ?? 0);
}
function ordered(value, key = '') {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('序列化拒絕非有限數值');
  if (Array.isArray(value)) {
    const result = value.map(item => ordered(item));
    if (result.length && result.every(item => item && typeof item.village === 'string')) result.sort(compareKey);
    if (['positive_area', 'degenerate', 'pure_contact', 'empty'].includes(key)) result.sort((a, b) => a - b);
    return result;
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort(compareText).map(k => [k, ordered(value[k], k)]));
  return value;
}
/** Canonical UTF-8 bytes; does not repair topology or remove any component/ring. */
function serializeCollection(collection) {
  const features = collection.features.map(feature => ({ ...feature, geometry: canonicalGeometry(feature.geometry) })).sort((a, b) => compareKey(a.properties, b.properties));
  return Buffer.from(JSON.stringify(ordered({ ...collection, features })) + '\n', 'utf8');
}
module.exports = { serializeCollection, compareText };
