import { element } from './controls.js';
import { normalize } from './search-text.js';

// Material-style 24px paths use the same outline weight as the overview navigation.
export function navigationIcon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('navigation-icon');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', { back: 'M20 12H4 M11 5l-7 7 7 7', next: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7', check: 'M4 12l5 5L20 6' }[kind]);
  svg.append(path); return svg;
}
export function backLink(name, href) {
  const link = element('a', name, { href, class: 'navigation-back' });
  link.prepend(navigationIcon('back')); return link;
}
/** Filter visible rows without touching URL/history or fetching remote indexes. */
export function filterList(label, rows) {
  const root = element('div', '', { class: 'navigation-list' });
  const input = element('input', '', { type: 'search', 'aria-label': label, placeholder: label });
  const list = element('div', '', { class: 'navigation-rows' });
  const empty = element('p', '沒有符合的項目', { role: 'status' });
  empty.hidden = true;
  list.append(...rows);
  input.oninput = () => {
    const query = normalize(input.value);
    for (const row of rows) row.hidden = !normalize(row.textContent).includes(query);
    empty.hidden = rows.some(row => !row.hidden);
  };
  root.append(input, list, empty);
  return root;
}
export function uniqueSchools(summaries) {
  return [...new Map(summaries.flatMap(s => s.schools || []).map(s => [s.code + '/' + s.level, s])).values()];
}
export function regionalSchools(data, summaries) {
  return uniqueSchools(summaries).map(school => {
    const units = Object.values(data.districts).filter(unit => unit[school.level]?.schools.includes(school.code));
    return { ...school, neighborhoods: units.length };
  }).filter(s => s.neighborhoods || s.regionCode === data.region.code);
}
