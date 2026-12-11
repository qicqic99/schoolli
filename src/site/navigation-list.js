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
/** A full-width peer choice; unavailable entries have no action. Metadata remains
 * in the accessible description and title when a narrow row visually truncates it. */
export function navigationRow({ label, detail = '', href, action, selected = false, focusKey, pressed = false, className = '' }) {
  const row = element('div', '', { class: 'navigation-row' });
  const choice = element(href ? 'a' : action ? 'button' : 'div', '', {
    class: 'navigation-choice' + (className ? ' ' + className : ''),
    'aria-label': label, title: detail ? `${label} · ${detail}` : label,
    ...(href ? { href } : action ? { type: 'button' } : { 'aria-disabled': 'true' }),
    ...(selected ? { 'aria-current': 'true' } : {}),
    ...(pressed ? { 'aria-pressed': String(selected) } : {}),
    ...(detail ? { 'aria-description': detail } : {}),
    ...(focusKey ? { 'data-region-focus': focusKey } : {}),
  });
  if (selected) choice.append(navigationIcon('check'));
  choice.append(element('span', label, { class: 'navigation-title' }));
  if (detail) choice.append(element('span', detail, { class: 'navigation-meta' }));
  if (action) choice.onclick = action;
  row.dataset.filterText = label + ' ' + detail;
  row.append(choice);
  return row;
}
export function navigationGroup(label, rows) {
  const group = element('section', '', { class: 'navigation-group' });
  group.append(element('h3', label), ...rows);
  return group;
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
    for (const item of rows) {
      if (item.classList.contains('navigation-group')) {
        const groupMatches = normalize(item.querySelector('h3').textContent).includes(query);
        for (const row of item.querySelectorAll('.navigation-row')) row.hidden = !groupMatches && !normalize(row.dataset.filterText).includes(query);
        item.hidden = ![...item.querySelectorAll('.navigation-row')].some(row => !row.hidden);
      } else item.hidden = !normalize(item.dataset.filterText).includes(query);
    }
    empty.hidden = rows.some(row => !row.hidden);
  };
  root.append(input, list, empty);
  return root;
}
/** Size visible lists to the remaining viewport and reveal the current row without
 * moving the document or stealing keyboard focus. Call after mounting or resizing. */
export function fitNavigationLists(root = document, reveal = true) {
  for (const list of root.querySelectorAll('.navigation-rows')) {
    if (!list.getClientRects().length) continue;
    const box = list.getBoundingClientRect();
    const popup = list.closest('[popover]');
    const bottom = popup ? Math.min(innerHeight - 16, popup.getBoundingClientRect().top + parseFloat(getComputedStyle(popup).maxHeight) - 16) : innerHeight - 24;
    list.style.maxHeight = Math.max(160, bottom - Math.max(0, box.top)) + 'px';
    const choice = list.querySelector('.navigation-choice[aria-current=true]');
    if (!reveal || !choice || !choice.getClientRects().length) continue;
    const heading = choice.closest('.navigation-group')?.querySelector('h3');
    const top = choice.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    list.scrollTop = Math.max(0, top - (heading?.getBoundingClientRect().height || 0) - 4);
  }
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
