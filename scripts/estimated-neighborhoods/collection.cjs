const { buildNeighborhoodGeometry } = require('./geometry.cjs');
const { toGeoJsonGeometry, coordinateOperation } = require('./coordinates.cjs');
const packageInfo = require('../../package.json');

/** Build a selected-neighborhood collection, without filesystem effects. Sources contain byte hashes supplied by the caller. */
function buildFeatureCollection(cityData, selection, sources) {
  if (!cityData || !Array.isArray(cityData.groups)) throw new Error('city-data 必須包含 groups');
  const names = new Set();
  for (const group of cityData.groups) {
    if (typeof group.name !== 'string' || /[/\\]/.test(group.name) || !group.name.length) throw new Error('正式里名不得為空或包含分隔符');
    const normalized = group.name.normalize('NFC');
    if (names.has(normalized)) throw new Error(`NFC 正規化後里名重複: ${normalized}`);
    names.add(normalized);
  }
  const { village, neighborhood } = selection;
  const group = cityData.groups.find(g => g.name === village);
  if (!group) throw new Error(`未知里名: ${village}`);
  const result = buildNeighborhoodGeometry(group, neighborhood);
  const id = `douliu/${group.name.normalize('NFC')}/${neighborhood}`;
  const features = result.polygons.length ? [{
    type: 'Feature', id,
    properties: { village: group.name, neighborhood, boundary_type: '推估鄰界', method: 'bounded_voronoi_50m', seed_count: result.seedCount },
    geometry: toGeoJsonGeometry(result.polygons),
  }] : [];
  const entry = { village: group.name, neighborhood, seed_count: result.seedCount, cell_stats: result.cellStats };
  const omitted = features.length ? [] : [{ ...entry, reason: result.seedCount ? 'no_positive_area_after_clip' : 'no_seed' }];
  return {
    type: 'FeatureCollection',
    metadata: {
      schema_version: 1,
      scope: { type: 'single_neighborhood', village: group.name, neighborhood },
      method: 'bounded_voronoi_50m', radius_m: 50,
      boundary_type: '推估鄰界',
      coordinate_operation: coordinateOperation,
      precision_policy: { metric_mask: 'centimetre-quantized displayed village ring', seed_coordinates: 'unchanged', output_coordinates: 'unrounded JSON double precision' },
      libraries: { node: process.versions.node, 'polyclip-ts': packageInfo.devDependencies['polyclip-ts'], proj4: packageInfo.devDependencies.proj4 },
      sources,
      counts: { registered_neighborhoods: 1, seed_count: result.seedCount, feature_count: features.length },
      manifest: [{ ...entry, feature_id: features.length ? id : null }],
      omitted,
    },
    features,
  };
}
module.exports = { buildFeatureCollection };
