import { element, overviewControls, labelTableColumns } from './controls.js';
import { overviewMap } from './overview-map.js';
const labels = { collected: '已收錄', partial: '部分收錄', uncollected: '尚未收錄' };
function badge(status) { return element('span', labels[status], { class: 'coverage-badge ' + status }); }
function years(regions) { return [...new Set(regions.flatMap(r => (r.announcements || []).map(a => a.academicYear)))].sort((a, b) => a - b).join('、'); }
/** Render coverage without fetching region packages. Selection callbacks update URL history. */
export function overview(coverage, params, update, countyBoundaries, regionBoundaries) {
  const root = element('div', '', { class: 'overview' });
  const nav = element('nav', '', { 'aria-label': '總覽導覽', class: 'overview-nav' });
  nav.append(element('a', '總覽', { href: '#/', 'aria-current': 'page' }));
  const prompt = element('p', '', { role: 'status', class: 'overview-prompt' });
  for (const [lens, label] of [['school', '學校'], ['address', '門牌'], ['area', '村里'], ['audit', '核對']]) {
    const button = element('button', label, { type: 'button' });
    button.onclick = () => {
      const town = coverage.regions.find(r => r.code === params.get('town') && r.package);
      if (town) location.hash = '/r/' + town.code + (lens === 'school' ? '' : '?lens=' + lens);
      else {
        prompt.textContent = '先搜尋，或在地圖、狀態表選擇已收錄的鄉鎮市區';
        document.querySelector('#national-query').focus();
      }
    };
    nav.append(button);
  }
  const icons = ['M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z M9 3v16 M15 5v16', 'M2 9l10-6 10 6-10 6z M6 12v6q6 5 12 0v-6 M22 9v9', 'M12 2v20 M3 5h16l3 3-3 3H3z M21 14H5l-3 3 3 3h16z', 'M3 21V9l5-4 5 4v12 M11 21V4l5-2 5 2v17 M6 12h3 M6 16h3 M15 6h3 M15 10h3 M15 14h3', 'M4 3h16v18H4z M7 9l2 2 3-4 M14 9h3 M7 16h10'];
  [...nav.children].forEach((item, i) => {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(icon.namespaceURI, 'path'); path.setAttribute('d', icons[i]); icon.append(path); item.prepend(icon);
  });
  root.append(nav);
  const panel = element('section', '', { class: 'coverage-panel', 'aria-label': '全國收錄概況' });
  panel.append(prompt);
  panel.append(element('h2', '全國總覽'), element('p', `全國 ${coverage.counties.length} 縣市 · ${coverage.regions.length} 鄉鎮市區 · 已收錄 ${coverage.regions.filter(r => r.package).length} 鄉鎮市區`));
  const controls = element('div', '', { class: 'overview-controls' });
  controls.append(...overviewControls(params, update)); panel.append(controls);
  const table = element('table', '', { 'aria-label': '各縣市收錄狀態' });
  const head = element('thead'), headings = element('tr');
  const sort = params.get('sort') || 'code', descending = sort.startsWith('-'), key = sort.replace(/^-/, '');
  for (const [column, title] of [['name', '縣市'], ['status', '收錄狀態'], ['year', '公告學年度'], ['count', '收錄區數'], ['reasons', '已知缺口原因']]) {
    const th = element('th', '', { scope: 'col', 'aria-sort': key === column ? descending ? 'descending' : 'ascending' : 'none' });
    const button = element('button', title + (key === column ? descending ? ' ↓' : ' ↑' : ' ↕'), { type: 'button', 'aria-label': '依' + title + '排序', 'data-region-focus': 'sort-' + column });
    button.onclick = () => update({ sort: key === column && !descending ? '-' + column : column }); th.append(button); headings.append(th);
  }
  head.append(headings); table.append(head);
  const body = element('tbody');
  let counties = coverage.counties.filter(c => !params.has('status') || params.get('status') === 'all' || c.status === params.get('status'));
  function sortValue(county) {
    if (key === 'status') return ['uncollected', 'partial', 'collected'].indexOf(county.status);
    if (key === 'year') return Math.max(0, ...coverage.regions.filter(r => r.countyCode === county.code).flatMap(r => (r.announcements || []).map(a => a.academicYear)));
    if (key === 'count') return county.collectedCount;
    if (key === 'reasons') return county.reasons.join('；');
    return county[key] || county.code;
  }
  counties = counties.slice().sort((a, b) => {
    const av = sortValue(a), bv = sortValue(b);
    const order = typeof av === 'number' ? av - bv : av.localeCompare(bv, 'zh-Hant');
    return (descending ? -order : order) || a.code.localeCompare(b.code);
  });
  for (const county of counties) {
    const row = element('tr', '', { class: county.code === params.get('county') ? 'is-selected' : '' });
    const name = element('td'); name.append(element('button', (county.code === params.get('county') ? '✓ ' : '') + county.name, { type: 'button', 'aria-label': county.name, 'aria-pressed': String(county.code === params.get('county')), 'data-region-focus': 'county-' + county.code }));
    name.firstChild.onclick = () => update({ county: county.code, town: null });
    const status = element('td'); status.append(badge(county.status));
    const regions = coverage.regions.filter(r => r.countyCode === county.code);
    row.append(name, status, element('td', years(regions) || '—'), element('td', `${county.collectedCount} / ${county.regionCount}`), element('td', county.reasons.join('；') || '—'));
    body.append(row);
  }
  table.append(body); labelTableColumns(table); panel.append(table);
  if (!counties.length) panel.append(element('p', '沒有符合收錄狀態的縣市', { role: 'status' }));
  root.append(panel);
  const mapPanel = element('section', '', { class: 'overview-map-panel', 'aria-label': '各縣市收錄地圖' });
  mapPanel.append(element('h3', '各縣市收錄地圖'), overviewMap(coverage, countyBoundaries, regionBoundaries, params, update));
  const legend = element('div', '', { class: 'overview-legend', 'aria-label': '收錄狀態圖例' });
  for (const [key, label] of [...Object.entries(labels), ['selected', '✓ 選定']]) {
    const item = element('span', label); item.prepend(element('i', '', { class: key, 'aria-hidden': 'true' })); legend.append(item);
  }
  mapPanel.append(legend);
  root.append(mapPanel);
  const county = coverage.counties.find(c => c.code === params.get('county'));
  if (county) {
    const towns = element('section', '', { 'aria-label': county.name + '鄉鎮市區', class: 'town-list' });
    towns.append(element('h3', county.name + '鄉鎮市區'));
    const back = element('button', '回到全國', { type: 'button' });
    back.onclick = () => update({ county: null, town: null }); towns.append(back);
    for (const town of coverage.regions.filter(r => r.countyCode === county.code)) {
      const row = element('div');
      const button = element('button', (town.code === params.get('town') ? '✓ ' : '') + town.name, { type: 'button', 'aria-label': town.name, 'data-region-focus': 'town-' + town.code, 'aria-pressed': String(town.code === params.get('town')) });
      button.onclick = () => update({ town: town.code });
      row.append(button, badge(town.status)); towns.append(row);
    }
    panel.insertBefore(towns, table);
    const town = coverage.regions.find(r => r.code === params.get('town'));
    if (town) {
      const card = element('section', '', { 'aria-label': '鄉鎮市區說明', class: 'overview-card' });
      card.append(element('h3', county.name + town.name), badge(town.status));
      if (town.package) {
        const s = town.statistics;
        card.append(element('p', `${s.villages} 村里 · ${s.neighborhoods} 登記里鄰 · 收錄門牌 ${s.records.toLocaleString('en-US')} 筆`),
          element('p', `學區涉及 ${s.primarySchools} 所國小、${s.juniorSchools} 所國中`));
        for (const a of town.announcements) card.append(element('p', `${a.academicYear} 學年度 · 學區公告 ${a.date}`));
        card.append(element('p', `門牌資料 ${town.addressDate}`), element('p', `官方村里界 ${town.villageVersion}`),
          element('a', '進入' + town.name, { href: '#/r/' + town.code, class: 'enter-region' }));
      } else card.append(element('p', county.reasons.join('；') || '本區域資料尚未收錄'));
      mapPanel.append(card);
    }
  }
  return root;
}
