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
/** Convert positive metric components without rounding; fail if any component or ring disappears. */
function toGeoJsonGeometry(polygons) {
  if (!Array.isArray(polygons) || !polygons.length) throw new Error('GeoJSON 必須有正面積部件');
  const coordinates = polygons.map((polygon, part) => polygon.map((ring, hole) => {
    const result = cleanRing(ring.map(toCrs84), `GeoJSON part ${part} ring ${hole}`);
    if (!result) throw new Error(`GeoJSON part ${part} ring ${hole}: 正面積環於轉換後消失`);
    if ((signedArea(result) > 0) !== (hole === 0)) result.reverse();
    return result;
  }));
  return coordinates.length === 1 ? { type: 'Polygon', coordinates: coordinates[0] } : { type: 'MultiPolygon', coordinates };
}
module.exports = { toCrs84, fromCrs84, toGeoJsonGeometry, coordinateOperation };
