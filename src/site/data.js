// Cache only validated successful responses, for this tab's lifetime (no persistence).
const cache = new Map();
const pending = new Map();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const regionCode = value => typeof value === 'string' && /^\d{8}$/.test(value);
const countyCode = value => typeof value === 'string' && /^\d{5}$/.test(value);
function displayGeometry(geometry) {
  if (!object(geometry) || !['Polygon', 'MultiPolygon'].includes(geometry.type) || !Array.isArray(geometry.coordinates)) return false;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.length > 0 && polygons.every(p => Array.isArray(p) && p.length > 0 && p.every(r => Array.isArray(r) && r.length >= 4
    && r.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90)
    && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]));
}
const count = value => Number.isInteger(value) && value >= 0;
function validate(file, data, version) {
  if (!object(data)) throw new Error(`${file}：資料內容不符`);
  if (data.formatVersion !== version) throw new Error(`${file}：資料格式版本不相容，請更新網站後重試`);
  let valid = true;
  if (file.startsWith('regions/')) {
    valid = data.region?.code === file.slice(8, -5) && typeof data.region.name === 'string'
      && typeof data.generation === 'string' && object(data.villages) && object(data.positions)
      && object(data.districts) && Array.isArray(data.rules)
      && data.rules.every(ref => /^[A-Za-z0-9_-]+$/.test(ref.announcementId))
      && typeof data.sources?.addresses?.date === 'string'
      && Object.values(data.villages).every(v => object(v) && typeof v.name === 'string' && Array.isArray(v.neighborhoods));
  } else if (file === 'coverage.json') {
    valid = Array.isArray(data.regions) && Array.isArray(data.counties)
      && data.counties.every(c => object(c) && countyCode(c.code) && typeof c.name === 'string' && strings(c.reasons)
        && ['collected', 'partial', 'uncollected'].includes(c.status) && count(c.regionCount) && count(c.collectedCount))
      && data.regions.every(r => object(r) && regionCode(r.code) && countyCode(r.countyCode) && typeof r.name === 'string'
        && ['collected', 'uncollected'].includes(r.status)
        && (!r.package || (object(r.statistics) && ['villages', 'neighborhoods', 'records', 'primarySchools', 'juniorSchools'].every(key => count(r.statistics[key]))
          && Array.isArray(r.announcements) && r.announcements.every(a => object(a) && Number.isInteger(a.academicYear) && typeof a.date === 'string')
          && typeof r.addressDate === 'string' && typeof r.villageVersion === 'string')));
  } else if (file.startsWith('boundaries/')) {
    const key = file.includes('counties') ? 'counties' : 'regions';
    valid = Array.isArray(data[key]) && data[key].length > 0 && data[key].every(item => object(item)
      && (key === 'counties' ? countyCode(item.code) : regionCode(item.code) && countyCode(item.countyCode))
      && typeof item.name === 'string' && displayGeometry(item.geometry));
  } else if (file === 'schools.json' || file.startsWith('school-districts/')) {
    valid = Array.isArray(data.schools) && data.schools.every(s => object(s) && typeof s.code === 'string' && /^\d{5}$/.test(s.countyCode));
    if (file.startsWith('school-districts/')) valid &&= data.countyCode === file.slice(17, -5)
      && data.schools.every(s => Array.isArray(s.rows) && s.rows.every(row => object(row) && regionCode(row.regionCode)));
    else valid &&= data.schools.every(s => regionCode(s.regionCode) && ['primary', 'junior'].includes(s.level)
      && ['name', 'shortName', 'address', 'regionName'].every(key => typeof s[key] === 'string')
      && strings(s.branchNames) && object(s.completeness) && typeof s.completeness.label === 'string' && strings(s.completeness.reasons)
      && object(s.siteStatus) && ['resolved', 'uncollected', 'unmatched'].includes(s.siteStatus.status) && typeof s.siteStatus.label === 'string');
  } else if (file.startsWith('announcements/')) {
    valid = data.announcement?.id === file.slice(14, -5)
      && Number.isInteger(data.announcement.academicYear) && typeof data.announcement.date === 'string';
  } else if (file === 'villages.json') valid = Array.isArray(data.villages) && data.villages.every(v => object(v)
    && typeof v.code === 'string' && typeof v.name === 'string' && regionCode(v.regionCode) && countyCode(v.countyCode) && typeof v.collected === 'boolean');
  else if (file === 'addresses.json') valid = Array.isArray(data.entries) && data.entries.every(e => object(e)
    && regionCode(e.regionCode) && countyCode(e.countyCode) && typeof e.name === 'string' && ['street', 'locality'].includes(e.kind)
    && Number.isInteger(e.records) && e.records >= 0)
    && (data.excludedAddresses === undefined || (Array.isArray(data.excludedAddresses) && data.excludedAddresses.every(e => object(e)
      && regionCode(e.regionCode) && countyCode(e.countyCode) && typeof e.address === 'string' && typeof e.reason === 'string'
      && object(e.fields) && typeof e.fields.village === 'string' && Number.isInteger(e.actualCount) && e.actualCount > 0)));
  if (!valid) throw new Error(`${file}：資料內容不符，請更新資料後重試`);
  return data;
}
// Static hosts with a size limit store <file>.gz. A host that adds Content-Encoding has already decoded the body.
async function readGzip(response) {
  const body = await response.blob();
  const head = new Uint8Array(await body.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Response(body).json();
  return new Response(body.stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
async function fetchJson(file, version) {
  const gzip = document.documentElement.hasAttribute('data-gzip');
  if (gzip && !('DecompressionStream' in globalThis)) throw new Error('瀏覽器版本過舊，無法讀取資料，請更新瀏覽器後重試');
  const response = await fetch(gzip ? file + '.gz' : file);
  if (!response.ok) throw new Error(`${file}：HTTP ${response.status}`);
  let data;
  try { data = await (gzip ? readGzip(response) : response.json()); }
  catch { throw new Error(`${file}：資料內容不符（無法讀取 JSON）`); }
  return validate(file, data, version);
}
/** Loads a website-relative JSON asset. Rejects HTTP, schema and version errors.
 * current() ties a request to its navigation: superseded responses never enter the cache.
 * Concurrent consumers share the fetch; only a still-current consumer can publish it.
 */
export async function loadJson(file, version = 1, current = () => true) {
  if (!/^(?:regions\/\d{8}|school-districts\/\d{5}|announcements\/[A-Za-z0-9_-]+|boundaries\/(?:counties|regions)|coverage|schools|villages|addresses)\.json$/.test(file))
    throw new Error('連結中的項目在目前資料版本找不到');
  if (!current()) throw new Error('已取消舊導覽');
  if (cache.has(file)) return cache.get(file);
  const key = file + ':' + version;
  if (!pending.has(key)) {
    const request = fetchJson(file, version).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  const data = await pending.get(key);
  if (!current()) throw new Error('已取消舊導覽');
  cache.set(file, data);
  return data;
}
export async function loadSearch(current) {
  return Promise.all(['schools.json', 'villages.json', 'addresses.json'].map(file => loadJson(file, 1, current)));
}
