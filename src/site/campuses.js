import { element } from './controls.js';

const statusLabels = {
  verified: '校址已核對',
  address: '門牌定位',
  extent: '校園範圍定位',
  pending: '位置待確認',
  unmatched: '校址未對應',
  uncollected: '區域尚未收錄',
};

export function schoolCampuses(school) {
  if (school.campuses?.length) return school.campuses;
  const { address, site, siteStatus } = school;
  const reviewStatus = site ? 'address'
    : siteStatus?.status === 'uncollected' ? 'uncollected'
    : siteStatus?.candidates?.length ? 'pending' : 'unmatched';
  return [
    { id: 'main', name: '本校', address, site, siteStatus, reviewStatus },
    ...(school.branchNames || []).map(name => ({
      name, reviewStatus: 'pending', reason: '分校缺少獨立定位證據',
    })),
  ];
}

export function campusLabel(campus) {
  return campus.id === 'main' ? '本校' : `分校 · ${campus.name}`;
}

export function campusStatusLabel(campus) {
  return statusLabels[campus.reviewStatus] || statusLabels.unmatched;
}

export function campusStatus(campus, school) {
  const status = campusStatusLabel(campus);
  const reason = campus.reason || campus.siteStatus?.reason;
  if (campus.reviewStatus === 'uncollected' && school.regionName)
    return `${status} · 校址位於${school.regionName}（尚未收錄）${reason ? ' · ' + reason : ''}`;
  return reason ? `${status} · ${reason}` : status;
}

function sourceLink(url, label) {
  try {
    if (['http:', 'https:'].includes(new URL(url).protocol))
      return element('a', label, { href: url, rel: 'noreferrer' });
  } catch {
    // A missing or invalid URL still allows the source and its date to appear.
  }
  return element('span', label);
}

export function campusDetails(campus, fallbackSources = {}) {
  const section = element('div', '', { class: 'campus-evidence' });
  const { site, containingVillages, extent } = campus;
  if (site?.address) section.append(element('p', `定位門牌 · ${site.address}`));
  for (const registration of site?.registrations || (site ? [site] : [])) {
    if (registration.villageName)
      section.append(element('p', `門牌登記 · ${registration.villageName}第 ${registration.neighborhood} 鄰`));
  }
  if (site && containingVillages)
    section.append(element('p', `點位所在村里 · ${containingVillages.map(({ regionName, name }) => (regionName || '') + name).join('、') || '未落入已檢查的官方村里界'}`));
  if (extent) {
    section.append(element('p', ['校園範圍', extent.name, `圖資 ${extent.surveyed.slice(0, 4)}-${extent.surveyed.slice(4)}`].join(' · ')));
    if (extent.doorplateMeters !== undefined)
      section.append(element('p', extent.doorplateMeters
        ? `門牌點位距校園範圍約 ${extent.doorplateMeters.toLocaleString('zh-TW')} 公尺` : '門牌點位在校園範圍內'));
    if (extent.note) section.append(element('p', extent.note));
  }
  const sources = { ...fallbackSources, ...campus.sources };
  for (const [key, label] of Object.entries({ directory: '教育部名錄', addresses: '門牌資料', villages: '官方村里界', extents: '國土測繪中心校園範圍圖' })) {
    const source = sources[key];
    if (!source) continue;
    const line = element('p');
    line.append(sourceLink(source.url, [label, source.date, source.version !== source.date && source.version].filter(Boolean).join(' · ')));
    section.append(line);
  }
  for (const evidence of campus.evidence || []) {
    const line = element('p');
    line.append(sourceLink(evidence.url, ['覆核來源', evidence.date].filter(Boolean).join(' · ')));
    if (evidence.quote) line.append(document.createTextNode(' · ' + evidence.quote));
    section.append(line);
  }
  return section;
}
