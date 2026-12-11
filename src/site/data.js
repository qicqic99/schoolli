// Cache only validated successful responses, for this tab's lifetime (no persistence).
const cache = new Map();
const pending = new Map();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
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
      && data.regions.every(r => /^\d{8}$/.test(r.code) && typeof r.name === 'string');
  } else if (file === 'schools.json' || file.startsWith('school-districts/')) {
    valid = Array.isArray(data.schools) && data.schools.every(s => typeof s.code === 'string' && /^\d{5}$/.test(s.countyCode));
    if (file.startsWith('school-districts/')) valid &&= data.countyCode === file.slice(17, -5);
  } else if (file.startsWith('announcements/')) {
    valid = data.announcement?.id === file.slice(14, -5)
      && Number.isInteger(data.announcement.academicYear) && typeof data.announcement.date === 'string';
  } else if (file === 'villages.json') valid = Array.isArray(data.villages);
  else if (file === 'addresses.json') valid = Array.isArray(data.entries);
  if (!valid) throw new Error(`${file}：資料內容不符，請更新資料後重試`);
  return data;
}
async function fetchJson(file, version) {
  const response = await fetch(file);
  if (!response.ok) throw new Error(`${file}：HTTP ${response.status}`);
  let data;
  try { data = await response.json(); }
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
