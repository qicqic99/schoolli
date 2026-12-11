import { normalize } from './search-text.js';
import { element } from './controls.js';
import { coverageLabels } from './query-state.js';
import { backLink, filterList, uniqueSchools, navigationIcon } from './navigation-list.js';
import { schoolDestination } from './school-navigation.js';

/** County navigation consumes coverage and optional, lazily loaded announcement summaries. */
export function countyNavigation({ coverage, county, params, update, summaries, json, current, highlight }) {
  const root = element('section', '', { class: 'county-navigation', 'aria-label': county.name + '導覽' });
  root.append(backLink('全國', '#/'), element('h2', county.name), element('p', coverageLabels[county.status]));
  if (county.status === 'uncollected') {
    root.append(element('p', county.reasons.join('；') || '本縣市資料尚未收錄'));
    return root;
  }
  const towns = coverage.regions.filter(r => r.countyCode === county.code);
  const schools = uniqueSchools(summaries);
  const isSchools = params.get('list') === 'schools';
  const tabs = element('nav', '', { role: 'tablist', 'aria-label': '縣市清單' });
  for (const [value, label] of [['towns', `鄉鎮市 ${towns.length}`], ['schools', `學校${summaries.length ? ' ' + schools.length : ''}`]]) {
    const selected = isSchools === (value === 'schools');
    const tab = element('button', label, { type: 'button', role: 'tab', 'aria-label': label, 'aria-selected': String(selected), tabindex: selected ? '0' : '-1', 'data-region-focus': 'list-' + value, 'aria-controls': 'county-list', id: 'county-tab-' + value });
    if (selected) tab.prepend(navigationIcon('check'));
    tab.onclick = () => update({ list: value });
    tab.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const target = e.key === 'Home' ? tabs.firstChild : e.key === 'End' ? tabs.lastChild : [...tabs.children].find(b => b !== tab);
      target.focus(); target.click();
    };
    tabs.append(tab);
  }
  root.append(tabs);
  const panel = element('div', '', { role: 'tabpanel', id: 'county-list', 'aria-labelledby': 'county-tab-' + (isSchools ? 'schools' : 'towns') });
  const content = element('section', '', { 'aria-label': isSchools ? '縣市學校' : county.name + '鄉鎮市區' });
  const rows = [];
  if (!isSchools) {
    for (const town of towns) {
      const row = element('div', '', { class: 'navigation-row' });
      const title = element(town.package ? 'a' : 'span', town.name, town.package ? { href: '#/r/' + town.code, 'aria-label': town.name } : {});
      row.append(title, element('span', coverageLabels[town.status], { class: 'navigation-meta' }));
      row.append(element('p', town.package ? `${town.statistics.villages} 村里 · ${town.statistics.primarySchools} 所國小、${town.statistics.juniorSchools} 所國中` : county.reasons.join('；') || '本區域資料尚未收錄', { class: 'navigation-meta' }));
      row.onmouseenter = () => highlight(town.code); row.onmouseleave = () => highlight(null);
      row.addEventListener('focusin', () => highlight(town.code)); row.addEventListener('focusout', () => highlight(null));
      rows.push(row);
    }
  } else {
    const sorted = schools.slice().sort((a, b) => a.regionCode.localeCompare(b.regionCode) || (a.level === b.level ? a.code.localeCompare(b.code) : a.level === 'primary' ? -1 : 1));
    for (const townCode of new Set(sorted.map(s => s.regionCode))) {
      const group = element('section', '', { class: 'navigation-school-group' });
      group.append(element('h3', sorted.find(s => s.regionCode === townCode).regionName));
      for (const school of sorted.filter(s => s.regionCode === townCode)) {
        const row = element('div', '', { class: 'navigation-row' });
        const button = element('button', school.shortName, { type: 'button', 'aria-label': school.shortName });
        button.onclick = async () => {
          button.disabled = true;
          const status = element('p', '學校資料載入中…', { role: 'status' }); row.append(status);
          try {
            const destination = await schoolDestination(school, coverage, json);
            if (!current()) return;
            if (destination) location.hash = destination;
            else {
              status.textContent = '目前沒有已收錄的學區里鄰';
              row.append(element('p', school.address), element('p', school.siteStatus.label), backLink(county.name + '總覽', '#/?county=' + county.code));
              row.setAttribute('role', 'region'); row.setAttribute('aria-label', '學校卡');
            }
          } catch (error) { if (current()) { status.setAttribute('role', 'alert'); status.textContent = error.message; } }
          finally { button.disabled = false; }
        };
        row.append(button, element('span', school.level === 'primary' ? '國小' : '國中', { class: 'navigation-meta' }), element('p', [school.completeness.label, ...school.completeness.reasons].join('；'), { class: 'navigation-meta' }));
        row.onmouseenter = () => highlight(school.regionCode); row.onmouseleave = () => highlight(null);
        row.addEventListener('focusin', () => highlight(school.regionCode)); row.addEventListener('focusout', () => highlight(null));
        group.append(row);
      }
      rows.push(group);
    }
  }
  const filtered = filterList(isSchools ? '篩選縣市學校' : '篩選鄉鎮市區', rows);
  if (isSchools) {
    const input = filtered.querySelector('input');
    input.oninput = () => {
      const value = normalize(input.value);
      for (const group of rows) {
        for (const row of group.querySelectorAll('.navigation-row')) row.hidden = !normalize(row.textContent).includes(value) && !normalize(group.querySelector('h3').textContent).includes(value);
        group.hidden = ![...group.querySelectorAll('.navigation-row')].some(row => !row.hidden);
      }
      filtered.querySelector('[role=status]').hidden = rows.some(row => !row.hidden);
    };
  }
  content.append(filtered); panel.append(content); root.append(panel); return root;
}
