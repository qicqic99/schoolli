const fs = require('node:fs');
const zlib = require('node:zlib');
const { sha256 } = require('../region-builder/input.cjs');
const { pointSegmentDistance } = require('../estimated-neighborhoods/coordinates.cjs');

// A doorplate can stand at a gate or across the road from the drawn campus.
const NEAR_METERS = 50;

function loadExtents(file, expectedSha256) {
  const bytes = fs.readFileSync(file);
  if (sha256(bytes) !== expectedSha256)
    throw new Error('school extent snapshot SHA-256 mismatch');
  const snapshot = JSON.parse(zlib.gunzipSync(bytes));
  if (snapshot.formatVersion !== 1 || snapshot.coordinateReferenceSystem !== 'EPSG:3826' ||
      !snapshot.extents?.length)
    throw new Error('invalid school extent snapshot');
  return snapshot;
}

// 範圍圖以「[那]拔」標示需要造字的字，比對時移除方括號。
const normalizeName = text => text.normalize('NFKC').replace(/[\s[\]]/g, '').replaceAll('台', '臺');
// The earliest school type in a name separates the school from its branch.
const types = [
  ['國民中小學', 'both'], ['國中(小)', 'both'], ['國(中)小', 'both'], ['國中小', 'both'],
  ['國民小學', 'primary'], ['國小', 'primary'], ['小學', 'primary'], ['實小', 'primary'],
  ['國民中學', 'junior'], ['國中', 'junior'],
  ['高級中等學校', 'senior'], ['高級中學', 'senior'], ['職業學校', 'senior'], ['高中', 'senior'],
  ['高工', 'senior'], ['女中', 'senior'], ['實中', 'senior'], ['中學', 'senior'],
  ['實驗教育學校', 'other'], ['實驗學校', 'other'], ['學校', 'other'],
];
function parseSchoolName(name, countyName, regionNames) {
  let text = normalizeName(name).replace(/\d+$/, '').replace(/^.+財團法人/, '').replace(/^財團法人/, '');
  const attached = /附設(?:國中|國民中學)部?$/.test(text);
  if (attached) text = text.replace(/附設(?:國中|國民中學)部?$/, '');
  text = text.replace(/(學校)\((?:國中|國小)\)$/, '$1');
  let found = null;
  for (const [word, kind] of types) {
    const index = text.indexOf(word);
    if (index > 0 && (!found || index < found.index || (index === found.index && word.length > found.word.length)))
      found = { index, word, kind };
  }
  if (!found) return null;
  let core = text.slice(0, found.index), town = '', founder = '';
  const branch = text.slice(found.index + found.word.length);
  const takeFounder = () => {
    const match = /^(國立|[縣市]立|私立|立)/.exec(core);
    if (!match) return;
    core = core.slice(match[0].length);
    founder ||= { 國立: 'national', 私立: 'private' }[match[0]] || 'local';
  };
  takeFounder();
  // 「新竹市立光華國民中學」的「市」屬於縣市名稱，先移除縣市再讀「立」。
  if (core.startsWith(countyName)) core = core.slice(countyName.length);
  takeFounder();
  for (const region of regionNames)
    if (core.length > region.length && core.startsWith(region)) {
      town = region;
      core = core.slice(region.length);
      break;
    }
  takeFounder();
  const trade = /(?:工業|商業|工商|商工|農工|家事|海事)(?:職業)?$/;
  const vocational = ['高工', '職業學校'].includes(found.word) || trade.test(core);
  core = core.replace(trade, '').replace(/高級$/, '')
    .replace(/(?:文化)?實驗$|女子$|完全$|雙語$|國際$/, '');
  return { core, kind: found.kind, branch: branch === '補校' ? '' : branch, town, founder, attached, vocational };
}
function rankKinds({ kind, attached }, level) {
  if (attached) return ['senior', 'both', 'other', 'junior'];
  if (kind === 'other') return ['other', 'both', level];
  if (kind === 'both') return ['both', level, 'other'];
  return [level, 'both', 'other', ...(level === 'junior' ? ['senior'] : [])];
}

function ringArea(ring) {
  let area = 0;
  for (let i = 1; i < ring.length; i++)
    area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
  return area / 2;
}
const extentArea = extent => Math.abs(extent.rings.reduce((sum, ring) => sum + ringArea(ring), 0));
function contains([x, y], rings) {
  let inside = false;
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++) {
      const [a, b] = ring[i - 1], [c, d] = ring[i];
      if (b > y !== d > y && x < a + ((y - b) * (c - a)) / (d - b)) inside = !inside;
    }
  return inside;
}
function edgeDistance(point, rings) {
  let distance = Infinity;
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++)
      distance = Math.min(distance, pointSegmentDistance(point, ring[i - 1], ring[i]));
  return distance;
}
function extentDistance(point, extent) {
  return contains(point, extent.rings) ? 0 : edgeDistance(point, extent.rings);
}
// The interior point farthest from the campus edge, to within one metre.
function interiorPoint(extent) {
  const points = extent.rings.flat();
  const [left, bottom, right, top] = points.reduce(([a, b, c, d], [x, y]) =>
    [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const cell = (x, y, half) => {
    const distance = edgeDistance([x, y], extent.rings) * (contains([x, y], extent.rings) ? 1 : -1);
    return { x, y, half, distance, limit: distance + half * Math.SQRT2 };
  };
  const size = Math.max(Math.min(right - left, top - bottom), 1);
  let queue = [], best = { distance: -Infinity };
  for (let x = left; x < right; x += size)
    for (let y = bottom; y < top; y += size) queue.push(cell(x + size / 2, y + size / 2, size / 2));
  while (queue.length) {
    for (const item of queue) if (item.distance > best.distance) best = item;
    queue = queue.filter(item => item.limit > best.distance + 1).flatMap(({ x, y, half }) => {
      const next = half / 2;
      return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy]) => cell(x + dx * next, y + dy * next, next));
    });
  }
  if (!(best.distance > 0)) throw new Error(`school extent ${extent.id} has no interior point`);
  return [Number(best.x.toFixed(2)), Number(best.y.toFixed(2))];
}

/**
 * Find the official campus polygons for each directory school.
 * `regionOf(point)` returns the eight-digit region containing a point, or null.
 */
function createExtentMatcher({ snapshot, administration, schools, regionOf, reviews = [] }) {
  const counties = new Map(administration.counties.map(county => [county.code, {
    name: normalizeName(county.name),
    regions: administration.regions.filter(region => region.countyCode === county.code)
      .map(region => normalizeName(region.name)).sort((a, b) => b.length - a.length),
  }]));
  const byName = new Map(), byCounty = new Map();
  for (const extent of snapshot.extents) {
    const name = normalizeName(extent.name), base = name.replace(/\d+$/, '');
    if (!byName.has(base)) byName.set(base, []);
    byName.get(base).push(extent);
    const region = regionOf(interiorPoint(extent));
    const countyCode = [...counties].find(([, county]) => name.startsWith(county.name))?.[0] || region?.slice(0, 5);
    if (!countyCode) continue;
    const parsed = parseSchoolName(extent.name, counties.get(countyCode).name, counties.get(countyCode).regions);
    if (!parsed) continue;
    if (!byCounty.has(countyCode)) byCounty.set(countyCode, []);
    byCounty.get(countyCode).push({ extent, region, ...parsed });
  }
  const reviewed = new Map();
  for (const review of reviews) {
    const key = [review.schoolCode, review.level, review.campus || ''].join('/');
    if (reviewed.has(key) || !review.reason?.trim() ||
        !schools.some(s => s.code === review.schoolCode && s.level === review.level && s.name === review.directoryName) ||
        (review.extent !== null && !byName.has(normalizeName(review.extent))))
      throw new Error(`invalid, stale or duplicate school extent review ${key}`);
    reviewed.set(key, review);
  }
  return function match(school, branchName = '') {
    const review = reviewed.get([school.code, school.level, branchName].join('/'));
    if (review) return { note: review.reason, extents: review.extent === null ? [] : byName.get(normalizeName(review.extent)) };
    const county = counties.get(school.countyCode), town = normalizeName(school.regionName);
    const wanted = parseSchoolName(school.name, county.name, county.regions);
    if (!wanted) return { extents: [] };
    let found = (byCounty.get(school.countyCode) || []).filter(item => item.core === wanted.core &&
      item.branch === normalizeName(branchName) && (!item.town || item.town === town) &&
      (item.kind !== 'senior' || item.vocational === wanted.vocational));
    const kind = rankKinds(wanted, school.level).find(kind => found.some(item => item.kind === kind));
    found = found.filter(item => item.kind === kind);
    // 「斗六市梅林國民小學」 and 「雲林縣立梅林國民小學1」 are two parts of one school.
    const sameFounder = found.filter(item => !item.founder || !wanted.founder || item.founder === wanted.founder);
    if (sameFounder.length) found = sameFounder;
    const inTown = found.filter(item => item.town === town || item.region === school.regionCode);
    if (inTown.length) found = inTown;
    // Several differently named campuses outside the school's town are not safe to choose between.
    else if (new Set(found.map(item => normalizeName(item.extent.name).replace(/\d+$/, ''))).size > 1)
      return { extents: [] };
    return { extents: found.map(item => item.extent) };
  };
}
/**
 * Compare one campus with its polygons. A doorplate at the campus keeps its position.
 * A missing or distant doorplate is replaced by a point inside the largest polygon.
 */
function locateByExtent(doorplate, { extents, note }, files) {
  if (!extents.length) return null;
  const describe = (extent, distance) => {
    const file = files.find(file => extent.id.startsWith(file.zone + '-'));
    return {
      extent: {
        name: extent.name.replace(/[[\]]|\d+$/g, ''), surveyed: extent.surveyed,
        ...(distance === undefined ? {} : { doorplateMeters: Math.round(distance) }), ...(note ? { note } : {}),
      },
      source: { url: file.dataset, date: file.date, filename: file.filename, sha256: file.sha256 },
    };
  };
  const nearest = doorplate && extents
    .map(extent => ({ extent, distance: extentDistance([doorplate.x, doorplate.y], extent) }))
    .sort((a, b) => a.distance - b.distance)[0];
  if (nearest?.distance <= NEAR_METERS) return { ...describe(nearest.extent, nearest.distance), site: null };
  const largest = [...extents].sort((a, b) => extentArea(b) - extentArea(a) || a.id.localeCompare(b.id))[0];
  const [x, y] = interiorPoint(largest);
  return { ...describe(largest, nearest?.distance), site: { x, y } };
}

module.exports = { loadExtents, createExtentMatcher, locateByExtent, parseSchoolName, interiorPoint, extentDistance };
