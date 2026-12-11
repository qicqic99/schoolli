import { element } from './controls.js';
import { coverageLabels } from './query-state.js';
import { backLink, filterList, navigationIcon, regionalSchools } from './navigation-list.js';
import { routeURL } from './route.js';

/** Build the current location and peer pickers from already loaded data only. */
export function breadcrumbs({ coverage, params, region, data, summaries = [], school, update }) {
  const nav = element('nav', '', { 'aria-label': '目前位置', class: 'breadcrumbs' });
  const countyCode = region?.countyCode || params.get('county');
  const county = coverage?.counties.find(c => c.code === countyCode);
  const parts = [{ label: '全國', href: '#/' }];
  if (county) parts.push({ label: county.name, href: '#/?county=' + county.code, kind: '縣市', items: coverage.counties.map(c => ({ label: c.name, detail: coverageLabels[c.status], selected: c.code === county.code, href: '#/?county=' + c.code })) });
  if (region) parts.push({ label: region.name, href: '#/r/' + region.code, kind: '鄉鎮市區', items: coverage.regions.filter(r => r.countyCode === countyCode).map(r => ({ label: r.name, selected: r.code === region.code, href: r.package ? '#/r/' + r.code : null, detail: r.package ? coverageLabels[r.status] : '尚未收錄：' + (county?.reasons.join('；') || '尚未建立區域資料包') })) });
  const regionHref = patch => {
    const next = new URLSearchParams(params);
    for (const key of ['site', 'addr', 'focus']) next.delete(key);
    for (const [key, value] of Object.entries(patch)) { if (value === null) next.delete(key); else next.set(key, value); }
    return routeURL({ path: '/r/' + region.code, params: next });
  };
  if (school && data) parts.push({ label: school.shortName, href: regionHref({ v: null, n: null }), kind: '學校', items: regionalSchools(data, summaries).sort((a, b) => a.level === b.level ? a.code.localeCompare(b.code) : a.level === 'primary' ? -1 : 1).map(s => ({ label: s.shortName, group: s.level === 'primary' ? '國小' : '國中', selected: s.code === school.code, action: () => update({ school: s.code, color: s.level }), detail: `${s.neighborhoods} 里鄰` })) });
  const village = data?.villages[params.get('v')];
  if (village) parts.push({ label: village.name, href: regionHref({ n: null }), kind: '村里', items: Object.values(data.villages).map(v => ({ label: v.name, selected: v.code === village.code, action: () => update({ v: v.code, n: null }), detail: `${v.neighborhoods.length} 鄰` })) });
  if (village && params.has('n')) parts.push({ label: params.get('n') + ' 鄰', href: regionHref({}), kind: '鄰', items: village.neighborhoods.map(n => ({ label: n.number + ' 鄰', selected: String(n.number) === params.get('n'), action: () => update({ n: String(n.number) }) })) });
  if (parts.length > 1) {
    const previous = parts.at(-2);
    const back = backLink(previous.label, previous.href); back.classList.add('breadcrumb-parent');
    back.setAttribute('aria-label', '上一層：' + previous.label); nav.append(back);
  }
  parts.forEach((part, index) => {
    const wrapper = element('span', '', { class: 'breadcrumb-part' + (index === parts.length - 1 ? ' breadcrumb-current' : '') });
    if (index) wrapper.append(navigationIcon('next'));
    if (!part.items) {
      wrapper.append(element('a', part.label, { href: part.href, ...(index === parts.length - 1 ? { 'aria-current': 'page' } : {}) }));
      nav.append(wrapper); return;
    }
    const button = element('button', part.label, { type: 'button', 'aria-label': part.label, 'aria-haspopup': 'dialog', 'data-region-focus': 'breadcrumb-' + index, 'aria-expanded': 'false', ...(index === parts.length - 1 ? { 'aria-current': 'page' } : {}) });
    button.append(navigationIcon('down'));
    const popup = element('div', '', { popover: 'auto', role: 'dialog', 'aria-label': '切換' + part.kind, class: 'breadcrumb-popup', id: 'breadcrumb-' + index });
    button.setAttribute('aria-controls', popup.id);
    const rows = part.items.map(item => {
      const row = element('div', '', { class: 'navigation-row' });
      const control = item.action ? element('button', item.label, { type: 'button', 'aria-label': item.label }) : element(item.href ? 'a' : 'span', item.label, item.href ? { href: item.href } : {});
      if (item.selected) { control.setAttribute('aria-current', 'true'); control.prepend(navigationIcon('check')); }
      if (item.action) control.dataset.regionFocus = 'breadcrumb-' + index;
      if (item.action) control.onclick = () => { popup.hidePopover(); button.focus(); item.action(); };
      row.append(control);
      if (item.detail) row.append(element('span', item.detail, { class: 'navigation-meta' }));
      if (item.group) row.prepend(element('span', item.group, { class: 'navigation-meta' }));
      return row;
    });
    const list = filterList('篩選' + part.kind, rows);
    popup.append(element('h2', '切換' + part.kind), list);
    const input = list.querySelector('input');
    popup.addEventListener('toggle', e => button.setAttribute('aria-expanded', String(e.newState === 'open')));
    button.onclick = () => {
      if (popup.matches(':popover-open')) { popup.hidePopover(); return; }
      popup.showPopover();
      const box = button.getBoundingClientRect();
      popup.style.left = Math.max(8, Math.min(box.left, innerWidth - popup.offsetWidth - 8)) + 'px';
      const top = Math.min(box.bottom + 8, innerHeight - 160);
      popup.style.top = top + 'px';
      popup.style.maxHeight = Math.min(innerHeight * 0.65, innerHeight - top - 8) + 'px';
      input.focus();
    };
    popup.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); popup.hidePopover(); button.focus(); return; }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const controls = rows.filter(row => !row.hidden).flatMap(row => [...row.querySelectorAll('a, button')]);
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement);
      const next = index < 0 ? (e.key === 'ArrowDown' ? 0 : controls.length - 1) : (index + (e.key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length;
      controls[next].focus();
    };
    wrapper.append(button, popup); nav.append(wrapper);
  });
  return nav;
}
