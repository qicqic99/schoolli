import { fitNavigationLists } from './navigation-list.js';
import { breadcrumbs } from './breadcrumbs.js';
import { regionView } from './region-view.js';
import { academicYearAt } from './versions.js';
import { element, regionControls } from './controls.js';
import { invalidRegionSelection, routeURL, updateRoute, readRoute } from './route.js';
import { loadJson, loadSearch } from './data.js';
import { searchResults } from './search.js';
import { overview } from './overview.js';
const app = document.querySelector('#app');
const countySummaries = new Map();
function searchForm({ value = '', mode = 'national' } = {}) {
  const sequence = navigation;
  const current = () => sequence === navigation;
  const form = element('form');
  if (mode === 'national') { form.className = 'national-search'; form.setAttribute('role', 'search'); form.setAttribute('aria-label', '全國搜尋'); }
  const input = element('input', '', { type: 'search', 'aria-label': mode === 'regional' ? '區域內搜尋' : '搜尋', value });
  if (mode === 'national') {
    input.id = 'national-query';
    input.placeholder = '搜尋全國地址、學校或村里';
    form.append(element('label', '全國搜尋', { for: input.id }));
  }
  if (mode === 'regional') input.placeholder = '搜尋區域內門牌';
  const status = element('div', '', { role: 'status' });
  async function prepareSearch() {
    loading(status, '搜尋載入中…');
    try { await loadSearch(current); if (current()) status.textContent = '搜尋已就緒'; }
    catch (error) { if (current()) showError(status, error, prepareSearch); }
  }
  input.onfocus = prepareSearch;
  form.append(input, element('button', mode === 'regional' ? '搜尋區域' : '搜尋', { type: 'submit' }), status);
  async function submit() {
    if (mode === 'regional') { changeRegion({ q: input.value }); return; }
    if (mode === 'national') {
      history.pushState(null, '', '#/search?q=' + encodeURIComponent(input.value));
      render();
    }
  }
  form.onsubmit = event => { event.preventDefault(); submit(); };
  return form;
}
async function renderPage(sequence) {
  const current = () => sequence === navigation;
  const json = (file, version) => loadJson(file, version, current);
  const { path: pathname, params } = readRoute();
  document.body.classList.toggle('is-overview', pathname === '/');
  document.querySelector('#national-search').replaceChildren(searchForm({ value: params.get('q') || '' }));
  document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ params }));
  loading(app, '資料載入中…');
  if (pathname.startsWith('/r/')) {
    const coverage = await json('coverage.json');
    if (!current()) return;
    const region = coverage.regions.find(region => region.code === pathname.slice(3));
    if (!region) {
      history.replaceState(null, '', '#/');
      await renderPage(sequence);
      if (current()) app.prepend(element('p', '連結中的項目在目前資料版本找不到', { role: 'status' }));
      return;
    }
    document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ coverage, region, params }));
    if (region.status === 'uncollected') {
      const county = coverage.counties.find(county => county.code === region.countyCode);
      app.replaceChildren(element('h2', county.name + region.name),
        element('p', '尚未收錄', { role: 'status' }),
        element('p', county.reasons.join('；') || '尚未建立區域資料包'),
        element('a', county.name + '總覽', { href: '#/?county=' + county.code }));
      return;
    }
    const data = await json(`regions/${pathname.slice(3)}.json`, 2);
    if (!current()) return;
    loading(app, '學區公告載入中…');
    const summaries = await Promise.all(data.rules.map(ref => json(`announcements/${ref.announcementId}.json`)));
    if (!current()) return;
    const changed = params.has('gen') && params.get('gen') !== data.generation;
    let invalid = invalidRegionSelection(data, params);
    let selectedSchool, schoolIndex;
    if (params.has('school')) {
      loading(app, '學校資料載入中…');
      selectedSchool = summaries.flatMap(summary => summary.schools || []).find(s => s.code === params.get('school'));
      invalid ||= !selectedSchool;
      if (!invalid) {
        schoolIndex = await json(`school-districts/${selectedSchool.countyCode}.json`);
        if (!current()) return;
      }
    }
    if (invalid) for (const key of [...params.keys()]) params.delete(key);
    history.replaceState(null, '', routeURL({ path: pathname, params }));
    app.replaceChildren(element('h2', data.region.name));
    if (invalid) app.append(element('p', '連結中的項目在目前資料版本找不到', { role: 'status' }));
    if (changed) app.append(element('p', '資料已更新，結果可能不同', { role: 'status' }));
    const academicYear = academicYearAt(new Date());
    for (const { announcement: a } of summaries) {
      app.append(element('p', `${a.academicYear} 學年度 · 學區公告 ${a.date}`, { class: 'region-version' }));
      if (a.academicYear < academicYear) app.append(element('p', '公告學年度已過期，請向主管機關確認最新公告', { role: 'status' }));
    }
    app.append(element('p', `門牌資料 ${data.sources.addresses.date}`, { class: 'region-version' }));
    const displayParams = new URLSearchParams(params);
    if (!displayParams.has('color') && selectedSchool && !invalid) displayParams.set('color', selectedSchool.level);
    document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ coverage, region, data, summaries, school: invalid ? undefined : selectedSchool, params, update: changeRegion }));
    const controls = regionControls(data, displayParams, changeRegion);
    const forms = [searchForm({ value: params.get('q') || '', mode: 'regional' })];
    const view = regionView({ data, summaries, params: displayParams, update: changeRegion,
      selectedSchool: invalid ? undefined : selectedSchool, schoolIndex: invalid ? undefined : schoolIndex, controls, forms });
    app.append(view); disposeRegion = view.dispose;
  } else if (pathname === '/search') {
    const [indexes, coverage] = await Promise.all([loadSearch(current), json('coverage.json')]);
    const results = await searchResults(params.get('q') || '', coverage, indexes, json, current);
    if (!current()) return;
    const angles = element('nav', '', { 'aria-label': '查詢角度', class: 'mobile-search-angles' });
    const prompt = element('p', '', { role: 'status' });
    for (const label of ['學校', '門牌', '村里', '核對']) {
      const choice = element('button', label, { type: 'button' });
      choice.onclick = () => {
        prompt.textContent = '先搜尋，或在地圖、狀態表選擇已收錄的鄉鎮市區';
        document.querySelector('#national-query').focus();
      };
      angles.append(choice);
    }
    app.replaceChildren(angles, prompt, element('h2', '全國搜尋'), results);
  } else {
    const [coverage, counties, regions] = await Promise.all(['coverage.json', 'boundaries/counties.json', 'boundaries/regions.json'].map(file => json(file)));
    if (!current()) return;
    const county = params.get('county'), town = params.get('town');
    const invalid = (county && !coverage.counties.some(c => c.code === county)) ||
      (town && !coverage.regions.some(r => r.code === town && r.countyCode === county)) ||
      (params.has('list') && (!county || !['towns', 'schools'].includes(params.get('list')))) ||
      (params.has('status') && !['all', 'collected', 'partial', 'uncollected'].includes(params.get('status'))) ||
      (params.has('sort') && !['code', 'name', 'status', 'year', 'count', 'reasons', '-name', '-status', '-year', '-count', '-reasons'].includes(params.get('sort')));
    if (invalid) for (const key of [...params.keys()]) params.delete(key);
    history.replaceState(null, '', routeURL({ path: '/', params }));
    const selectedCounty = params.get('county');
    let summaries = countySummaries.get(selectedCounty) || [];
    if (params.get('list') === 'schools' && !countySummaries.has(selectedCounty)) {
      const ids = [...new Set(coverage.regions.filter(r => r.countyCode === selectedCounty).flatMap(r => (r.announcements || []).map(a => a.id)))];
      summaries = await Promise.all(ids.map(id => json(`announcements/${id}.json`)));
      if (!current()) return;
      countySummaries.set(selectedCounty, summaries);
    }
    document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ coverage, params }));
    app.replaceChildren(overview({ coverage, params, update: changeRegion, countyBoundaries: counties, regionBoundaries: regions, summaries, json, current }));
    if (invalid) app.querySelector('.coverage-panel').prepend(element('p', '連結中的項目在目前資料版本找不到', { role: 'status' }));
  }
}
function loading(parent, message) {
  parent.replaceChildren(element('p', message, { role: 'status' }), element('progress', '', { 'aria-label': message }));
}
function showError(parent, error, retry) {
  const button = element('button', '重試', { type: 'button' });
  button.onclick = retry;
  parent.replaceChildren(element('p', error.message, { role: 'alert' }), button);
}
function changeRegion(patch) {
  const active = document.activeElement;
  const focus = active?.dataset.regionFocus ? {
    key: active.dataset.regionFocus,
    queryExpanded: active.closest('.region-query-controls')?.classList.contains('query-expanded'),
    scope: active.closest('[aria-label]') === active ? active.parentElement.closest('[aria-label]')?.getAttribute('aria-label') : active.closest('[aria-label]')?.getAttribute('aria-label'),
  } : null;
  updateRoute(patch, () => render(focus));
}
let navigation = 0, disposeRegion;
async function render(focus = null) {
  disposeRegion?.(); disposeRegion = null;
  const sequence = ++navigation;
  try {
    await renderPage(sequence);
    if (sequence === navigation && focus?.key) {
      if (focus.queryExpanded) {
        app.querySelector('.region-query-controls')?.classList.add('query-expanded');
        app.querySelector('.mobile-query-toggle')?.setAttribute('aria-expanded', 'true');
      }
      const candidates = [...document.querySelectorAll('[data-region-focus]')].filter(node => node.dataset.regionFocus === focus.key);
      const target = candidates.find(node => node.parentElement.closest('[aria-label]')?.getAttribute('aria-label') === focus.scope) || candidates[0] || app.querySelector('[role=tab][aria-selected=true]') || app.querySelector('.overview-map [role=button]');
      target?.focus();
    }
    if (sequence === navigation) fitNavigationLists();
    if (sequence === navigation && matchMedia('(max-width: 860px)').matches && app.querySelector('.address-answer')) window.scrollTo(0, 0);
  }
  catch (error) { if (sequence === navigation) showError(app, error, render); }
}
addEventListener('hashchange', render);
addEventListener('resize', () => fitNavigationLists());
document.fonts.ready.then(() => fitNavigationLists());
render();
