const { buildNeighborhoodGeometry } = require('./geometry.cjs');
const { toGeoJsonGeometry, coordinateOperation } = require('./coordinates.cjs');
const { summarizeVillageMetrics, summarizeCityMetrics } = require('./city-metrics.cjs');
const { compareText } = require('./canonical.cjs');
const packageInfo = require('../../package.json');

function summarizeCounts(entries) {
  return {
    registered_neighborhoods: entries.length,
    seeded_neighborhoods: entries.filter(entry => entry.seed_count > 0).length,
    seed_count: entries.reduce((sum, entry) => sum + entry.seed_count, 0),
    feature_count: entries.filter(entry => entry.feature_id !== null).length,
    omitted_neighborhoods: entries.filter(entry => entry.feature_id === null).length,
  };
}

/** Build one registered neighborhood, or the whole city when selection is null, without filesystem effects.
 * Sources contain official names, versions and byte hashes supplied by the caller.
 */
function buildFeatureCollection(cityData, selection, sources, prepared = null) {
  if (!cityData || !Array.isArray(cityData.groups)) throw new Error('city-data 必須包含 groups');
  const names = new Set();
  for (const group of cityData.groups) {
    if (typeof group.name !== 'string' || /[/\\]/.test(group.name) || !group.name.length) throw new Error('正式里名不得為空或包含分隔符');
    const normalized = group.name.normalize('NFC');
    if (names.has(normalized)) throw new Error(`NFC 正規化後里名重複: ${normalized}`);
    names.add(normalized);
  }
  let selectedGroups = [...cityData.groups].sort((a, b) => compareText(a.name, b.name));
  if (selection !== null) {
    const group = cityData.groups.find(g => g.name === selection?.village);
    if (!group) throw new Error(`未知里名: ${selection?.village}`);
    selectedGroups = [group];
  }
  const features = [], manifest = [], omitted = [], villages = [];
  for (const group of selectedGroups) {
    if (!Array.isArray(group.neis) || !group.neis.length) throw new Error(`${group.name}: 必須包含登記鄰清單`);
    const entries = [], results = [];
    for (const neighborhood of selection === null ? [...group.neis].sort((a, b) => a - b) : [selection.neighborhood]) {
      const result = prepared ? prepared.entries.get(JSON.stringify([group.name, neighborhood])) : buildNeighborhoodGeometry(group, neighborhood);
      if (!result) throw new Error(`${group.name} 鄰 ${neighborhood}: 米制盤點遺漏`);
      results.push(result);
      const id = `douliu/${group.name.normalize('NFC')}/${neighborhood}`;
      if (result.polygons.length) {
        let geometry;
        try { geometry = toGeoJsonGeometry(result.polygons); }
        catch (error) { throw new Error(`${group.name} 鄰 ${neighborhood}: ${error.message}`); }
        features.push({
          type: 'Feature', id,
          properties: { village: group.name, neighborhood, boundary_type: '推估鄰界', method: 'bounded_voronoi_50m', seed_count: result.seedCount },
          geometry,
        });
      }
      const entry = { village: group.name, neighborhood, seed_count: result.seedCount, cell_stats: structuredClone(result.cellStats) };
      const record = { ...entry, feature_id: result.polygons.length ? id : null };
      entries.push(record);
      manifest.push(record);
      if (!result.polygons.length) omitted.push({ ...entry, reason: result.seedCount ? 'no_positive_area_after_clip' : 'no_seed' });
    }
    villages.push({ village: group.name, counts: summarizeCounts(entries), ...(prepared ? structuredClone(prepared.villages.get(group.name)) : summarizeVillageMetrics(group, results)) });
  }
  return {
    type: 'FeatureCollection',
    metadata: {
      schema_version: 1,
      scope: selection === null ? { type: 'citywide' } : { type: 'single_neighborhood', village: selectedGroups[0].name, neighborhood: selection.neighborhood },
      method: 'bounded_voronoi_50m', radius_m: 50,
      boundary_type: '推估鄰界',
      coordinate_operation: structuredClone(coordinateOperation),
      precision_policy: { metric_mask: 'centimetre-quantized displayed village ring', seed_coordinates: 'unchanged', output_coordinates: 'unrounded JSON double precision' },
      libraries: { node: process.versions.node, 'polyclip-ts': packageInfo.devDependencies['polyclip-ts'], proj4: packageInfo.devDependencies.proj4 },
      sources: structuredClone(sources),
      ...(prepared ? { normalization_policy: structuredClone(prepared.normalized.normalization_policy), metric_engine: structuredClone(prepared.normalized.engine), normalization_differences: structuredClone(prepared.differences.summary) } : {}),
      counts: summarizeCounts(manifest),
      overlap_measure: { type: 'multiplicity_excess', definition: 'A k-fold covered area contributes k-1 times its area; equivalent to sum(neighborhood areas) minus area(union(neighborhoods))', city_aggregation: 'sum_of_village_measurements' },
      ...summarizeCityMetrics(villages),
      villages,
      manifest,
      omitted,
    },
    features,
  };
}
module.exports = { buildFeatureCollection };
