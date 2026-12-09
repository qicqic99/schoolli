const proj4 = require('proj4');
const { signedArea, cleanRing } = require('./geometry.cjs');

const source = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0 +units=m +no_defs';
const target = '+proj=longlat +datum=WGS84 +axis=enu +no_defs';
const transform = proj4(source, target);
const coordinateOperation = {
  source: 'EPSG:3826', target: 'OGC:CRS84',
  name: 'Inverse of Taiwan 2-degree TM zone 121 + TWD97 to WGS 84 (1) + longitude/latitude axis order',
  datum_operation: 'EPSG:3830 (PROJ DERIVED_FROM(EPSG):3830)',
  accuracy_m: 1, axis_order: ['longitude', 'latitude'], ballpark: false,
  area_of_use: { name: 'Taiwan onshore and offshore, including Penghu', bbox: [114.32, 17.36, 123.61, 26.96] },
  source_definition: source, target_definition: target,
  reference: { pyproj: '3.7.1', proj: '9.5.1', epsg: 'v11.022', proj_data: '1.20', network: false, pipeline: 'proj=pipeline step inv proj=tmerc lat_0=0 lon_0=121 k=0.9999 x_0=250000 y_0=0 ellps=GRS80 step proj=unitconvert xy_in=rad xy_out=deg' },
  numerical_round_trip_tolerance_m: 0.000001,
};
function finitePoint(point) {
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error('座標必須是有限二維數值');
  return point;
}
/** EPSG:3826 metres to [longitude, latitude]; fixed EPSG:3830 zero translation, nominal accuracy 1 m. */
function toCrs84(point) { return finitePoint(transform.forward(finitePoint(point))); }
/** Inverse of the same fixed operation; numerical round trips do not establish survey accuracy. */
function fromCrs84(point) { return finitePoint(transform.inverse(finitePoint(point))); }
const edgePolicy = { source_edge_max_deviation_m: 0.00025, validation_max_chord_m: 10, validation_max_deviation_m: 0.0001, recursion_limit: 24 };
function interpolate(a, b, fraction) { return a.map((value, axis) => value + fraction * (b[axis] - value)); }
function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], squared = dx * dx + dy * dy;
  const fraction = squared ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / squared)) : 0;
  return Math.hypot(point[0] - a[0] - fraction * dx, point[1] - a[1] - fraction * dy);
}
function convertedEdge(a, b, left, right, depth = 0) {
  const deviation = Math.max(...[.25, .5, .75].map(t => pointSegmentDistance(fromCrs84(interpolate(left, right, t)), a, b)));
  if (deviation <= edgePolicy.source_edge_max_deviation_m) return [right];
  if (depth >= edgePolicy.recursion_limit) throw new Error('米制長邊轉換加密超過遞迴上限');
  const middle = interpolate(a, b, .5), converted = toCrs84(middle);
  return [...convertedEdge(a, middle, left, converted, depth + 1), ...convertedEdge(middle, b, converted, right, depth + 1)];
}
/** Sample final geographic straight edges, including interior curvature, in metric space. */
function sampleCrs84Ring(ring, { maxChordM = edgePolicy.validation_max_chord_m, maxDeviationM = edgePolicy.validation_max_deviation_m } = {}) {
  function segment(a, b, left, right, depth = 0) {
    const deviation = Math.max(...[.25, .5, .75].map(t => pointSegmentDistance(fromCrs84(interpolate(a, b, t)), left, right)));
    if (Math.hypot(right[0] - left[0], right[1] - left[1]) <= maxChordM && deviation <= maxDeviationM) return [right];
    if (depth >= edgePolicy.recursion_limit) throw new Error('成品經緯直線回驗加密超過遞迴上限');
    const middle = interpolate(a, b, .5), projected = fromCrs84(middle);
    return [...segment(a, middle, left, projected, depth + 1), ...segment(middle, b, projected, right, depth + 1)];
  }
  const output = [fromCrs84(ring[0])];
  for (let i = 1; i < ring.length; i++) output.push(...segment(ring[i - 1], ring[i], fromCrs84(ring[i - 1]), fromCrs84(ring[i])));
  return output;
}
/** Convert positive metric components without rounding; deterministically split curved long edges. */
function toGeoJsonGeometry(polygons) {
  if (!Array.isArray(polygons) || !polygons.length) throw new Error('GeoJSON 必須有正面積部件');
  const coordinates = polygons.map((polygon, part) => polygon.map((ring, hole) => {
    const metric = cleanRing(ring, `metric part ${part} ring ${hole}`);
    if (!metric) throw new Error(`metric part ${part} ring ${hole}: 正面積環消失`);
    const converted = [toCrs84(metric[0])];
    for (let i = 1; i < metric.length; i++) converted.push(...convertedEdge(metric[i - 1], metric[i], toCrs84(metric[i - 1]), toCrs84(metric[i])));
    const result = cleanRing(converted, `GeoJSON part ${part} ring ${hole}`);
    if (!result) throw new Error(`GeoJSON part ${part} ring ${hole}: 正面積環於轉換後消失`);
    if ((signedArea(result) > 0) !== (hole === 0)) result.reverse();
    return result;
  }));
  return coordinates.length === 1 ? { type: 'Polygon', coordinates: coordinates[0] } : { type: 'MultiPolygon', coordinates };
}
module.exports = { toCrs84, fromCrs84, toGeoJsonGeometry, coordinateOperation, edgePolicy, sampleCrs84Ring, pointSegmentDistance };
