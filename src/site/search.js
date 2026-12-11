import { element } from './controls.js';
import { routeURL } from './route.js';

function normalize(value) {
  return value.normalize('NFKC').replace(/\s/g, '').replace(/-/g, '之').replaceAll('台', '臺').replaceAll('路ㄧ段', '路一段');
}
function schoolName(value) {
  return normalize(value).replaceAll('國民小學', '國小').replaceAll('國民中學', '國中').replace(/^(?:國立|市立|縣立|私立|立)/, '');
}
function rank(name, query) {
  name = normalize(name);
  return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3;
}
function regionURL(code, values) {
  return routeURL({ path: '/r/' + code, params: new URLSearchParams(values) });
}
function scopeQuery(query, coverage) {
  let counties = coverage.counties.filter(c => query.startsWith(normalize(c.name)));
  if (counties.length) query = query.slice(normalize(counties[0].name).length);
  let regions = coverage.regions.filter(r => (!counties.length || counties.some(c => c.code === r.countyCode)));
  const named = regions.filter(r => query.startsWith(normalize(r.name)));
  if (named.length) { regions = named; query = query.slice(normalize(named[0].name).length); }
  return { query, regions, limited: counties.length > 0 || named.length > 0 };
}

function countyLink(county) {
  return element('a', county.name + '總覽', { href: '#/?county=' + county.code });
}
function uncollected(card, county) {
  card.append(element('p', '尚未收錄'), element('p', county.reasons.join('、') || '本區資料尚未收錄'), countyLink(county));
}

/** Render national index matches. json and current belong to the active navigation. */
export async function searchResults(value, coverage, [registry, villages, addresses], json, current) {
  const root = element('section', '', { class: 'national-results', 'aria-label': '搜尋結果' });
  const scoped = scopeQuery(normalize(value), coverage);
  const query = scoped.query;
  if (!normalize(value)) { root.append(element('p', '請輸入地址、學校或村里')); return root; }
  const allowed = new Set(scoped.regions.map(r => r.code));
  const results = [];
  if (scoped.limited && scoped.regions.every(r => !r.package)) {
    for (const countyCode of new Set(scoped.regions.map(r => r.countyCode))) {
      const county = coverage.counties.find(c => c.code === countyCode);
      const notice = element('aside');
      notice.append(element('h3', county.name));
      uncollected(notice, county);
      root.append(notice);
    }
  }
  for (const school of registry.schools.filter(s => allowed.has(s.regionCode))) {
    const score = Math.min(...[school.name, school.shortName, ...school.branchNames].map(n => rank(schoolName(n), schoolName(query))));
    if (!query || score > 2) continue;
    const card = element('article');
    card.append(element('h3', school.shortName), element('p', school.address),
      element('p', school.siteStatus.status === 'uncollected' ? `校址位於${school.regionName}（尚未收錄）` : `${school.siteStatus.label}${school.siteStatus.reason ? '：' + school.siteStatus.reason : ''}`),
      element('p', `${school.completeness.label}${school.completeness.reasons.length ? '：' + school.completeness.reasons.join('、') : ''}`));
    const button = element('button', '開啟' + school.shortName, { type: 'button' });
    button.onclick = async () => {
      button.disabled = true;
      const status = element('p', '學校資料載入中…', { role: 'status' });
      card.append(status);
      try {
        let region = coverage.regions.find(r => r.code === school.regionCode && r.package);
        if (!region) {
          const index = await json(`school-districts/${school.countyCode}.json`);
          if (!current()) return;
          const district = index.schools.find(s => s.code === school.code && s.level === school.level);
          const counts = new Map();
          for (const row of district?.rows || []) counts.set(row.regionCode, (counts.get(row.regionCode) || 0) + 1);
          region = coverage.regions.filter(r => r.package && counts.has(r.code))
            .sort((a, b) => counts.get(b.code) - counts.get(a.code) || a.code.localeCompare(b.code))[0];
        }
        if (!current()) return;
        if (region) location.hash = regionURL(region.code, { school: school.code, color: school.level });
        else {
          card.setAttribute('role', 'region'); card.setAttribute('aria-label', '學校卡');
          status.textContent = '目前沒有已收錄的學區里鄰';
          if (!card.querySelector('a')) card.append(countyLink(coverage.counties.find(c => c.code === school.countyCode)));
        }
      } catch (error) { if (current()) { status.setAttribute('role', 'alert'); status.textContent = error.message; } }
      finally { button.disabled = false; }
    };
    card.append(button);
    results.push({ type: 'school', score, regionCode: school.regionCode, records: 0, card });
  }
  for (const village of villages.villages.filter(v => allowed.has(v.regionCode))) {
    const score = rank(village.name, query);
    if (!query || score > 2) continue;
    const region = coverage.regions.find(r => r.code === village.regionCode);
    const county = coverage.counties.find(c => c.code === village.countyCode);
    const card = element('article');
    const title = county.name + region.name + village.name;
    if (village.collected) card.append(element('a', title, { href: regionURL(region.code, { lens: 'area', v: village.code }) }));
    else { card.append(element('h3', title)); uncollected(card, county); }
    results.push({ type: 'village', score, regionCode: village.regionCode, records: 0, card });
  }
  const addressQueries = new Map(scoped.regions.map(region => {
    const village = villages.villages.filter(v => v.regionCode === region.code && query.startsWith(normalize(v.name)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    return [region.code, { text: village ? query.slice(normalize(village.name).length) : query, village }];
  }));
  for (const excluded of addresses.excludedAddresses || []) {
    const local = addressQueries.get(excluded.regionCode);
    if (!local || !local.text || rank(excluded.address, local.text) > 2 ||
        (local.village && normalize(local.village.name) !== normalize(excluded.fields.village))) continue;
    const region = coverage.regions.find(r => r.code === excluded.regionCode);
    const county = coverage.counties.find(c => c.code === excluded.countyCode);
    const card = element('article');
    card.append(element('h3', county.name + region.name + excluded.fields.village + excluded.address),
      element('p', excluded.reason), element('p', `來源排除 ${excluded.actualCount} 筆；不判定學區`), countyLink(county));
    results.push({ type: 'address', score: rank(excluded.address, local.text), regionCode: region.code, records: 0, card });
  }
  const entries = addresses.entries.filter(entry => {
    const text = addressQueries.get(entry.regionCode)?.text;
    return text && (text.startsWith(normalize(entry.name)) || normalize(entry.name).startsWith(text));
  });
  const candidates = [...new Set(entries.map(entry => entry.regionCode))];
  if (candidates.length > 1) {
    for (const code of candidates) {
      const matching = entries.filter(entry => entry.regionCode === code);
      const region = coverage.regions.find(r => r.code === code);
      const county = coverage.counties.find(c => c.code === region.countyCode);
      const local = addressQueries.get(code);
      const card = element('article');
      card.append(element('a', county.name + region.name + '：' + matching.map(e => e.name).join('、'),
        { href: regionURL(code, { lens: 'address', q: query, ...(local.village ? { v: local.village.code } : {}) }) }));
      for (const entry of matching) card.append(element('p', `${entry.name} · 該${entry.kind === 'street' ? '路段' : '地名'}收錄門牌 ${entry.records} 筆`));
      results.push({ type: 'address', score: Math.min(...matching.map(e => rank(e.name, local.text))),
        regionCode: code, records: matching.reduce((sum, entry) => sum + entry.records, 0), card });
    }
  }
  if (candidates.length === 1) {
    const code = candidates[0];
    const data = await json(`regions/${code}.json`, 2);
    if (!current()) return root;
    const local = addressQueries.get(code);
    for (const position of Object.values(data.positions)) {
      for (const [site, registration] of Object.entries(position.registrations)) {
        const villageCode = site.split('~')[1];
        if (local.village && local.village.code !== villageCode) continue;
        for (const [key, records] of Object.entries(registration.addresses)) {
          const address = key.slice(site.length + 1);
          const score = rank(address, local.text);
          if (score > 2) continue;
          const card = element('article');
          card.append(element('a', data.region.countyName + data.region.name + data.villages[villageCode].name + address + ` · 第 ${site.split('~')[2]} 鄰`,
            { href: regionURL(code, { lens: 'address', site, addr: address }) }));
          results.push({ type: 'address', score, regionCode: code, records, card });
        }
      }
    }
  }
  const order = query.includes('號') ? ['address', 'school', 'village'] : ['school', 'village', 'address'];
  results.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.score - b.score || b.records - a.records || a.regionCode.localeCompare(b.regionCode));
  root.append(...results.map(r => r.card));
  if (!results.length && !root.children.length) {
    root.append(element('p', '查無已收錄的門牌', { role: 'status' }), element('p', '可改用學校名稱或村里名稱搜尋，或補上縣市、鄉鎮市區。'));
    const suggestions = [...registry.schools.map(s => ({ ...s, suggestion: s.shortName })), ...villages.villages.map(v => ({ ...v, suggestion: v.name }))]
      .filter(item => allowed.has(item.regionCode) && query.includes(normalize(item.suggestion)));
    for (const item of suggestions) {
      const region = coverage.regions.find(r => r.code === item.regionCode);
      const county = coverage.counties.find(c => c.code === item.countyCode);
      root.append(element('a', '建議搜尋：' + item.suggestion, { href: '#/search?q=' + encodeURIComponent(county.name + region.name + item.suggestion) }));
    }
  }
  return root;
}
