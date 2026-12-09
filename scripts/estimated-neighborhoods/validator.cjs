const GeoJSONReader = require('jsts/org/locationtech/jts/io/GeoJSONReader.js').default;
const IsValidOp = require('jsts/org/locationtech/jts/operation/valid/IsValidOp.js').default;
const clip = require('polyclip-ts');
const { signedArea, cleanRing, buildNeighborhoodGeometry } = require('./geometry.cjs');
const { sampleCrs84Ring, pointSegmentDistance, edgePolicy } = require('./coordinates.cjs');
const { runMetricWorker } = require('./metric-inventory.cjs');
const { validateRequiredMembers } = require('./publication-contract.cjs');
const reader = new GeoJSONReader();

function polygonsOf(geometry, context) {
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) throw new Error(`${context}: 只接受 Polygon/MultiPolygon`);
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  if (!Array.isArray(polygons) || !polygons.length) throw new Error(`${context}: 正面積部件消失`);
  return polygons;
}
function validateGeometry(geometry, context, geographic = false) {
  const polygons = polygonsOf(geometry, context);
  for (const [part, polygon] of polygons.entries()) {
    if (!Array.isArray(polygon) || !polygon.length) throw new Error(`${context} part ${part}: 外環消失`);
    for (const [hole, ring] of polygon.entries()) {
      const where = `${context} part ${part} ring ${hole}`;
      if (!Array.isArray(ring) || ring.length < 4 || ring.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) throw new Error(`${where}: 無效有限二維環`);
      if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) throw new Error(`${where}: 未閉合`);
      if (geographic && ring.some(p => p[0] < -180 || p[0] > 180 || p[1] < -90 || p[1] > 90)) throw new Error(`${where}: 經緯度範圍無效`);
      if (geographic && (signedArea(ring) === 0 || (signedArea(ring) > 0) !== (hole === 0))) throw new Error(`${where}: 無效環方向或正面積環消失`);
    }
  }
  const valid = new IsValidOp(reader.read(geometry));
  if (!valid.isValid()) throw new Error(`${context}: 無效幾何 ${valid.getValidationError()}`);
  return polygons;
}
const validationPolicy = { boundary_tolerance_m: 0.001, area_tolerance_m2: 0.000001, ...edgePolicy };
function area(polygons) { return polygons.reduce((sum, polygon) => sum + polygon.reduce((value, ring, i) => value + (i ? -1 : 1) * Math.abs(signedArea(ring)), 0), 0); }
function perimeter(polygons) { return polygons.reduce((sum, polygon) => sum + polygon.reduce((value, ring) => value + ring.slice(1).reduce((length, point, i) => length + Math.hypot(point[0] - ring[i][0], point[1] - ring[i][1]), 0), 0), 0); }
function edges(polygons) { return polygons.flatMap(polygon => polygon.flatMap(ring => ring.slice(1).map((point, i) => [ring[i], point]))); }
function directedBoundary(from, to, maxChordM) {
  const segments = edges(to);
  let maximum = 0;
  for (const [a, b] of edges(from)) {
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxChordM));
    for (let i = 0; i <= steps; i++) {
      const point = a.map((value, axis) => value + i / steps * (b[axis] - value));
      maximum = Math.max(maximum, Math.min(...segments.map(([left, right]) => pointSegmentDistance(point, left, right))));
    }
  }
  return maximum;
}
function compareCoverage(reference, observed, context, sampling) {
  const missing = area(clip.difference(reference, observed)), extra = area(clip.difference(observed, reference));
  const referencePerimeter = perimeter(reference);
  const boundary = Math.max(directedBoundary(reference, observed, sampling.maxChordM), directedBoundary(observed, reference, sampling.maxChordM));
  const threshold = validationPolicy.boundary_tolerance_m * referencePerimeter + validationPolicy.area_tolerance_m2;
  const uncertainty = sampling.maxDeviationM;
  const areaUncertainty = uncertainty * referencePerimeter;
  if (missing + extra > threshold + areaUncertainty || boundary > validationPolicy.boundary_tolerance_m + uncertainty) throw new Error(`${context}: 覆蓋偏差超標 missing=${missing} extra=${extra} boundary=${boundary} m`);
  if (missing + extra + areaUncertainty > threshold || boundary + uncertainty > validationPolicy.boundary_tolerance_m) {
    const error = new Error(`${context}: 近容差判定需繼續細分`); error.code = 'REFINE'; throw error;
  }
  return { missing_m2: missing, extra_m2: extra, symmetric_difference_m2: missing + extra, reference_perimeter_m: referencePerimeter, maximum_sampled_boundary_deviation_m: boundary };
}
function matchParts(reference, observed, context, sampling) {
  if (reference.length !== observed.length) throw new Error(`${context}: 正面積部件數改變 ${reference.length} -> ${observed.length}`);
  const available = new Set(observed.map((_, index) => index));
  for (const [part, polygon] of reference.entries()) {
    let selected, maximum = 0;
    for (const index of available) {
      const overlap = area(clip.intersection([polygon], [observed[index]]));
      if (overlap > maximum) { maximum = overlap; selected = index; }
    }
    if (selected === undefined) throw new Error(`${context} part ${part}: 正面積部件覆蓋消失`);
    available.delete(selected);
    const result = observed[selected];
    if (polygon.length !== result.length) throw new Error(`${context} part ${part}: 洞數改變 ${polygon.length - 1} -> ${result.length - 1}`);
    compareCoverage([polygon], [result], `${context} part ${part}`, sampling);
    const holes = new Set(result.slice(1).map((_, index) => index + 1));
    for (let hole = 1; hole < polygon.length; hole++) {
      let matched, largest = 0;
      for (const index of holes) {
        const overlap = area(clip.intersection([[polygon[hole]]], [[result[index]]]));
        if (overlap > largest) { largest = overlap; matched = index; }
      }
      if (matched === undefined) throw new Error(`${context} part ${part} ring ${hole}: 正面積洞覆蓋消失`);
      holes.delete(matched);
      compareCoverage([[polygon[hole]]], [[result[matched]]], `${context} part ${part} ring ${hole}`, sampling);
    }
  }
}
/** Validate approved normalized references with GEOS instead of the failing polyclip overlay kernel.
 * Every observed polygon here comes from the parsed final temporary-file bytes and geographic-edge sampling.
 */
function validatePreparedCollection(collection, cityData, references) {
  const seen = new Set(), pending = [];
  for (const feature of collection.features) {
    const { village, neighborhood } = feature.properties;
    const context = `${village} 鄰 ${neighborhood}`, key = JSON.stringify([village, neighborhood]);
    if (seen.has(key)) throw new Error(`${context}: 重複 Feature`);
    seen.add(key);
    const group = cityData.groups.find(item => item.name === village), reference = references.get(key);
    if (!group || !reference) throw new Error(`${context}: Feature 超出指定匯出範圍`);
    validateGeometry({ type: 'MultiPolygon', coordinates: reference }, `${context} 正規化米制來源`);
    const final = validateGeometry(feature.geometry, context, true);
    pending.push({ village, neighborhood, reference, final, mask: cleanRing(group.ring, `${context} 里界`), sampling: { maxChordM: edgePolicy.validation_max_chord_m, maxDeviationM: edgePolicy.validation_max_deviation_m, refinements: 0 } });
  }
  for (const [key, reference] of references) {
    const [village, neighborhood] = JSON.parse(key);
    if (reference.length && !seen.has(key)) throw new Error(`${village} 鄰 ${neighborhood}: 正面積 Feature 遺失`);
    if (!reference.length && seen.has(key)) throw new Error(`${village} 鄰 ${neighborhood}: 無面積來源不得發布 Feature`);
  }
  const results = [];
  let work = pending;
  while (work.length) {
    const entries = work.map(entry => {
      const observed = entry.final.map(polygon => polygon.map(ring => sampleCrs84Ring(ring, entry.sampling)));
      validateGeometry({ type: 'MultiPolygon', coordinates: observed }, `${entry.village} 鄰 ${entry.neighborhood} 回投影`);
      const { final, ...reference } = entry;
      return { ...reference, observed };
    });
    const batch = runMetricWorker({ operation: 'validate', entries });
    const refined = new Set(batch.refine.map(([village, neighborhood]) => JSON.stringify([village, neighborhood])));
    if (batch.validation.length + refined.size !== entries.length) throw new Error('GEOS 最終位元組驗證核銷鍵數不符');
    results.push(...batch.validation);
    work = work.filter(entry => refined.has(JSON.stringify([entry.village, entry.neighborhood]))).map(entry => {
      if (entry.sampling.refinements >= edgePolicy.recursion_limit) throw new Error(`${entry.village} 鄰 ${entry.neighborhood}: 近容差判定超過遞迴上限`);
      return { ...entry, sampling: { maxChordM: entry.sampling.maxChordM / 2, maxDeviationM: entry.sampling.maxDeviationM / 4, refinements: entry.sampling.refinements + 1 } };
    });
  }
  return { collection, validation: results };
}
/** Parse the actual final UTF-8 bytes and reject invalid geometry without repair. */
function validateCollectionBytes(bytes, { cityData, expectedMetric, contract } = {}) {
  const collection = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features) || collection.crs !== undefined) throw new Error('成品必須是無 crs 的 FeatureCollection');
  if (!cityData || !Array.isArray(cityData.groups)) throw new Error('發布成品必須提供 cityData 作米制回驗');
  for (const feature of collection.features) {
    const properties = feature?.properties;
    const group = cityData.groups.find(item => item.name === properties?.village);
    const neighborhood = properties?.neighborhood;
    const context = `${properties?.village} 鄰 ${neighborhood} Feature`;
    if (!group || !Number.isSafeInteger(neighborhood) || !group.neis.includes(neighborhood)) throw new Error(`${context}: 未知登記鍵`);
    const seedCount = group.cells.filter(([index]) => group.sites[index][2] === neighborhood).length;
    if (feature.type !== 'Feature' || feature.id !== `douliu/${group.name.normalize('NFC')}/${neighborhood}` || properties.boundary_type !== '推估鄰界' || properties.method !== 'bounded_voronoi_50m' || properties.seed_count !== seedCount) throw new Error(`${context}: 身分、方法、標示或種子數契約不符`);
  }
  if (!contract) throw new Error('發布契約缺少可信 metadata');
  validateRequiredMembers(collection.metadata, contract);
  const scope = contract.scope;
  if (!scope || !['single_neighborhood', 'citywide'].includes(scope.type)) throw new Error('成品 scope 必須明確指定單里鄰或全市');
  const references = new Map();
  for (const group of cityData.groups) {
    if (scope.type === 'single_neighborhood' && group.name !== scope.village) continue;
    for (const neighborhood of group.neis) {
      if (scope.type === 'single_neighborhood' && neighborhood !== scope.neighborhood) continue;
      const metricKey = JSON.stringify([group.name, neighborhood]);
      const reference = expectedMetric ? expectedMetric.get(metricKey) : buildNeighborhoodGeometry(group, neighborhood).polygons;
      if (!reference) throw new Error(`${group.name} 鄰 ${neighborhood}: 米制回驗來源鍵遺漏`);
      references.set(JSON.stringify([group.name, neighborhood]), reference);
    }
  }
  if (!references.size) throw new Error('成品 scope 沒有對應登記來源鍵');
  if (expectedMetric) return validatePreparedCollection(collection, cityData, references);
  const results = [];
  const seen = new Set();
  for (const feature of collection.features) {
    const { village, neighborhood } = feature.properties;
    const context = `${village} 鄰 ${neighborhood}`;
    const key = JSON.stringify([village, neighborhood]);
    if (seen.has(key)) throw new Error(`${context}: 重複 Feature`);
    seen.add(key);
    const group = cityData.groups.find(item => item.name === village);
    if (!group) throw new Error(`${context}: 未知來源里`);
    const reference = references.get(key);
    if (!reference) throw new Error(`${context}: Feature 超出指定匯出範圍`);
    validateGeometry({ type: 'MultiPolygon', coordinates: reference }, `${context} 米制來源`);
    const final = validateGeometry(feature.geometry, context, true);
    let sampling = { maxChordM: edgePolicy.validation_max_chord_m, maxDeviationM: edgePolicy.validation_max_deviation_m };
    for (let refinement = 0; ; refinement++) {
      try {
        const observed = final.map(polygon => polygon.map(ring => sampleCrs84Ring(ring, sampling)));
        validateGeometry({ type: 'MultiPolygon', coordinates: observed }, `${context} 回投影`);
        matchParts(reference, observed, context, sampling);
        const measures = compareCoverage(reference, observed, context, sampling);
        const mask = [[cleanRing(group.ring, `${context} 里界`)]];
        const maskEdges = edges(mask);
        const outsideParts = clip.difference(observed, mask);
        const outside = area(outsideParts);
        let outsideDistance = 0;
        for (const polygon of outsideParts) for (const ring of polygon) for (const point of ring) outsideDistance = Math.max(outsideDistance, Math.min(...maskEdges.map(([a, b]) => pointSegmentDistance(point, a, b))));
        if (outsideDistance > validationPolicy.boundary_tolerance_m + sampling.maxDeviationM) throw new Error(`${context}: 超出里界 ${outsideDistance} m`);
        if (outsideDistance + sampling.maxDeviationM > validationPolicy.boundary_tolerance_m) { const error = new Error(`${context}: 近里界容差判定需繼續細分`); error.code = 'REFINE'; throw error; }
        results.push({ village, neighborhood, ...measures, outside_mask_m2: outside, maximum_sampled_outside_mask_distance_m: outsideDistance, components: observed.length, holes: observed.reduce((sum, polygon) => sum + polygon.length - 1, 0), sampling: { ...sampling, refinements: refinement } });
        break;
      } catch (error) {
        if (error.code !== 'REFINE') throw error;
        if (refinement >= edgePolicy.recursion_limit) throw new Error(`${context}: 近容差判定超過遞迴上限`);
        sampling = { maxChordM: sampling.maxChordM / 2, maxDeviationM: sampling.maxDeviationM / 4 };
      }
    }
  }
  for (const [key, reference] of references) {
    const [village, neighborhood] = JSON.parse(key);
    if (reference.length && !seen.has(key)) throw new Error(`${village} 鄰 ${neighborhood}: 正面積 Feature 遺失`);
    if (!reference.length && seen.has(key)) throw new Error(`${village} 鄰 ${neighborhood}: 無面積來源不得發布 Feature`);
  }
  return { collection, validation: results };
}
module.exports = { validateCollectionBytes, validationPolicy };
