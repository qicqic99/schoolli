import { neighborhoodRanges } from './region-keys.js';
import { element, regionButton as button } from './controls.js';
import { doorplate } from './doorplate.js';
import { campusDetails, campusLabel, campusStatus, campusStatusLabel, schoolCampuses } from './campuses.js';
import { districtKinds } from './district-style.js';
import { defaultValue, routeURL } from './route.js';
import { conditions } from './district-text.js';
import { versions } from './versions.js';
const number = value => value.toLocaleString('zh-TW');
export function schoolCard({ data, summaries, school, schoolScope, params, focusSite, district, optionalSchools, update, showLedger, downloadLedger }) {
    const card = element('section', '', {
      role: 'region',
      'aria-label': '學校卡',
      class: 'selected-school-card',
    });
    const { label, reasons } = district?.completeness || school.completeness;
    const scope = ['完整', '不完整'].includes(label) ? '公告範圍' + label : label;
    const heading = element('div', '', { class: 'school-card-heading' });
    heading.append(
      element('h3', school.shortName),
      element('p', scope + (reasons.length ? '：' + reasons.join('、') : '')),
    );
    card.append(heading);
    const location = element('div', '', { class: 'school-location' });
    const campuses = schoolCampuses(school);
    const selected = campuses.find(campus => campus.id === params.get('campus')) || campuses[0];
    if (selected.site?.address && selected.site.villageName)
      location.append(doorplate(
        `${selected.site.villageName}第 ${selected.site.neighborhood} 鄰`,
        selected.site.address,
      ));
    location.append(element('p', selected.address || '校址地址未記載', { class: 'school-address' }));
    const sites = element('details', '', { class: 'school-campus-details' });
    const title = campuses.length > 1 ? campusLabel(selected) + ' · ' : '';
    sites.append(element('summary', title + campusStatusLabel(selected)));
    for (const campus of campuses) {
      const section = element('section', '', { class: 'school-campus' });
      if (campuses.length > 1) {
        section.append(element('h4', campusLabel(campus)));
        if (campus !== selected)
          section.append(element('p', campus.address || '校址地址未記載'));
      }
      if (campus !== selected || campus.reason || campus.siteStatus?.reason || campus.reviewStatus === 'uncollected')
        section.append(element('p', campusStatus(campus, school)));
      if (campus.id === 'main' && school.address && school.address !== campus.address)
        section.append(element('p', '教育部名錄地址 · ' + school.address));
      const fallbackSources = school.regionCode === data.region.code ? data.sources : {};
      section.append(campusDetails(campus, fallbackSources));
      if (campus.site) {
        const locate = button(campus.id === 'main' ? '定位本校' : `定位${campus.name}`, () => {
          const layers = new Set((params.get('layers') ?? defaultValue('layers')).split(',').filter(Boolean));
          if (params.get('campus') === campus.id && layers.has('pins') && !params.has('site') && !params.has('focus')) {
            focusSite();
            return;
          }
          layers.add('pins');
          update({
            campus: campus.id,
            site: null, addr: null, focus: null, layers: [...layers].join(','),
          });
        });
        locate.dataset.regionFocus = 'campus-' + campus.id;
        locate.setAttribute('aria-label', locate.textContent);
        locate.setAttribute('aria-pressed', String(campus === selected));
        section.append(locate);
      }
      sites.append(section);
    }
    location.append(sites);
    const counts = (district?.rows || []).reduce(
      (sum, row) => ({
        belonging: sum.belonging + row.records.belonging,
        pending: sum.pending + row.records.pending,
      }),
      { belonging: 0, pending: 0 },
    );
    card.append(
      element(
        'p',
        `門牌屬於 ${number(counts.belonging)} 筆 · 待核對 ${number(counts.pending)} 筆`,
      ),
    );
    const coverageGroups = new Map();
    for (const row of district?.rows || []) {
      const key = `${row.regionCode}/${row.villageCode}`;
      if (!coverageGroups.has(key)) coverageGroups.set(key, []);
      coverageGroups.get(key).push(row);
    }
    const actions = element('div', '', { class: 'school-ledger-actions' });
    actions.append(button('學區里鄰一覽表', showLedger), button('下載 CSV', downloadLedger));
    card.append(actions);

    const details = element('details');
    details.append(element('summary', '公告說明'));
    const notesSection = element('div');
    const notes = summaries
      .flatMap((summary) => summary.schoolNotes || [])
      .filter(
        (note) =>
          note.schoolCode === school.code && note.level === school.level,
      );
    for (const note of notes)
      notesSection.append(
        element('p', `${note.tags.join('、')} · ${note.sourceText}`),
      );
    for (const s of optionalSchools.values())
      if (s.schoolCode === school.code && s.level === school.level)
        details.append(element('p', `全縣可自由轉入 · ${s.sourceText}`));
    for (const item of district?.unmappedLocalities || [])
      details.append(element('p', `對不到村里的範圍：${item.sourceText}`));
    details.append(versions(data, summaries));
    const coverage = element('div', '', { class: 'coverage-villages' });
    const schoolNames = new Map(summaries.flatMap(summary => summary.schools || [])
      .filter(peer => peer.level === school.level).map(peer => [peer.code, peer.shortName]));
    const townSections = new Map();
    for (const group of coverageGroups.values()) {
      const row = group[0];
      const special = new Map();
      for (const { result, neighborhood } of group) {
        if (!result || result.kind === 'single') continue;
        const text = [result.label, conditions(result)].filter(Boolean).join(' · ');
        if (!special.has(text)) special.set(text, []);
        special.get(text).push(neighborhood);
      }
      for (const [text, numbers] of special) {
        notesSection.append(element('p', `${row.villageName} ${neighborhoodRanges(numbers.sort((a, b) => a - b))} 鄰 · ${text || '公告未載明'}`));
      }
      const numbers = group.map(item => item.neighborhood).sort((a, b) => a - b);
      if (!(schoolScope?.regions.length > 1)) {
        coverage.append(coverageLink(data, row, school, update, numbers));
        continue;
      }
      const region = schoolScope.regions.find(region => region.code === row.regionCode);
      if (!townSections.has(row.regionCode)) {
        const section = element('section', '', { class: 'school-town-coverage' });
        section.append(element('h4', region?.name || row.regionCode));
        coverage.append(section);
        townSections.set(row.regionCode, { section, types: new Map() });
      }
      const { section, types } = townSections.get(row.regionCode);
      const byKind = new Map();
      for (const item of group) {
        const kind = item.result?.kind || 'pending';
        let label = kind === 'single' ? '一般學區' : districtKinds[kind];
        if (kind === 'free') {
          const partners = item.result.schools.filter(code => code !== school.code)
            .map(code => schoolNames.get(code) || code);
          label = row.regionCode !== school.regionCode ? '跨區自由學區' : '自由學區';
          if (partners.length) label += ' · 與' + partners.join('、') + '共用';
        }
        if (!byKind.has(label)) byKind.set(label, []);
        byKind.get(label).push(item.neighborhood);
      }
      for (const [label, neighborhoods] of byKind) {
        if (!types.has(label)) {
          const subgroup = element('div');
          subgroup.append(element('strong', label, { class: 'school-coverage-kind' }));
          section.append(subgroup);
          types.set(label, subgroup);
        }
        types.get(label).append(coverageLink(data, row, school, update, neighborhoods.sort((a, b) => a - b)));
      }
    }
    details.append(notesSection);
    const areas = element('details', '', { class: 'school-coverage', 'data-disclosure': 'coverage' });
    areas.open = !matchMedia('(max-width: 860px)').matches;
    areas.append(element('summary', `學區涵蓋 ${coverageGroups.size} 村里 · ${district?.rows.length || 0} 鄰`), coverage);
    actions.before(areas);
    card.append(location);
    card.append(details);
  return card;
}
export function coverageLink(data, row, school, update, neighborhoods) {
  const focus = `${row.villageCode}:${(neighborhoods || [row.neighborhood]).join(',')}`;
  const label = neighborhoods
    ? `${row.villageName} · ${neighborhoodRanges(neighborhoods)} 鄰`
    : `${row.villageName}第 ${row.neighborhood} 鄰`;
  if (!data.villages[row.villageCode]) {
    const params = new URLSearchParams({ school: school.code, color: school.level, focus });
    return element('a', neighborhoods ? label + ' · 到該區地圖' : '到該區地圖', {
      href: routeURL({ path: '/r/' + row.regionCode, params }), title: label,
    });
  }
  return button(label, () => update({
    ...(neighborhoods ? { q: null, v: null, n: null, audit: null, campus: null } : {}),
    site: null, addr: null, focus,
  }));
}
