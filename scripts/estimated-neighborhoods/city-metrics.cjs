const clip = require('polyclip-ts');
const { signedArea } = require('./geometry.cjs');

function polygonArea(polygons) {
  return polygons.reduce((sum, polygon) => sum + polygon.reduce((area, ring, index) => area + (index ? -1 : 1) * Math.abs(signedArea(ring)), 0), 0);
}
function emptyCellStats() { return { positive_area: [], degenerate: [], pure_contact: [], empty: [] }; }
function countCellStats(stats) { return Object.fromEntries(Object.entries(stats).map(([name, indices]) => [name, indices.length])); }

/** Measure clipped neighborhood results in EPSG:3826 without changing their geometry.
 * Repeated coverage is multiplicity excess: a k-fold covered region contributes k-1 times its area.
 * Cell indices are local to this village; each manifest entry retains its own neighborhood indices.
 */
function summarizeVillageMetrics(group, results) {
  const cellStats = emptyCellStats();
  let covered = [], excessArea = 0;
  try {
    for (const result of results) {
      for (const key of Object.keys(cellStats)) cellStats[key].push(...result.cellStats[key]);
      if (!result.polygons.length) continue;
      if (covered.length) excessArea += polygonArea(clip.intersection(covered, result.polygons));
      covered = covered.length ? clip.union(covered, result.polygons) : result.polygons;
    }
    const uncovered = covered.length ? clip.difference([group.ring], covered) : [[group.ring]];
    for (const indices of Object.values(cellStats)) indices.sort((a, b) => a - b);
    return {
      areas: {
        mask_area_m2: Math.abs(signedArea(group.ring)),
        coverage_area_m2: polygonArea(covered),
        uncovered_area_m2: polygonArea(uncovered),
        multiplicity_excess_area_m2: excessArea,
      },
      cell_stats: cellStats,
      cell_counts: countCellStats(cellStats),
    };
  } catch (error) { throw new Error(`${group.name}: 全里覆蓋統計失敗: ${error.message}`); }
}

/** Sum village-local measurements; official village masks are not merged or reassigned. */
function summarizeCityMetrics(villages) {
  const areaNames = villages.length ? Object.keys(villages[0].areas) : ['mask_area_m2', 'coverage_area_m2', 'uncovered_area_m2', 'multiplicity_excess_area_m2'];
  const areas = Object.fromEntries(areaNames.map(name => [name, 0]));
  const cellCounts = countCellStats(emptyCellStats());
  for (const village of villages) {
    for (const key of Object.keys(areas)) areas[key] += village.areas[key];
    for (const key of Object.keys(cellCounts)) cellCounts[key] += village.cell_counts[key];
  }
  const conditioned = villages.length && villages.every(village => village.conditioned_areas) ? Object.fromEntries(areaNames.map(name => [name, villages.reduce((sum, village) => sum + village.conditioned_areas[name], 0)])) : null;
  return { areas, ...(conditioned ? { conditioned_areas: conditioned } : {}), cell_counts: cellCounts };
}
module.exports = { summarizeVillageMetrics, summarizeCityMetrics };
