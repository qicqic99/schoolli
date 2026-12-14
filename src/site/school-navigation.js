import { routeURL } from './route.js';

/** Resolve a school to a collected region; null keeps the school information visible.
 * Only the fallback needs a county district index. Never loads the global registry.
 */
export async function schoolDestination(school, coverage, json, campusId) {
  let region = coverage.regions.find(r => r.code === school.regionCode && r.package);
  if (!region) {
    const index = await json(`school-districts/${school.countyCode}.json`);
    const district = index.schools.find(s => s.code === school.code && s.level === school.level);
    const counts = new Map();
    for (const row of district?.rows || []) counts.set(row.regionCode, (counts.get(row.regionCode) || 0) + 1);
    region = coverage.regions.filter(r => r.package && counts.has(r.code))
      .sort((a, b) => counts.get(b.code) - counts.get(a.code) || a.code.localeCompare(b.code))[0];
  }
  if (!region) return null;
  const params = new URLSearchParams({ school: school.code, color: school.level });
  if (campusId) params.set('campus', campusId);
  return routeURL({ path: '/r/' + region.code, params });
}
