import { fitNavigationLists } from './navigation-list.js';
import { combineSchoolRegions, schoolScopeRegions } from './school-scope.js';
import { breadcrumbs } from './breadcrumbs.js';
import { regionView } from './region-view.js';
import { academicYearAt, academicYearLabel } from './versions.js';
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
  if (mode === 'regional') {
    input.placeholder = '輸入街路與門牌號碼';
    input.dataset.regionFocus = 'regional-query';
  }
  const status = element('div', '', { role: 'status' });
  async function prepareSearch() {
    loading(status, '搜尋載入中…');
    try { await loadSearch(current); if (current()) status.textContent = '搜尋已就緒'; }
    catch (error) { if (current()) showError(status, error, prepareSearch); }
  }
  if (mode === 'national') input.onfocus = prepareSearch;
  form.append(input, element('button', mode === 'regional' ? '搜尋區域' : '搜尋', { type: 'submit' }), status);
  async function submit() {
    if (mode === 'regional') { changeRegion({ lens: 'address', q: input.value }); return; }
    if (mode === 'national') {
      history.pushState(null, '', '#/search?q=' + encodeURIComponent(input.value));
      render();
    }
  }
  form.onsubmit = event => { event.preventDefault(); submit(); };
  return form;
}
async function renderPage(current, replaceRoute, selectingSchool) {
  const json = (file, version) => loadJson(file, version, current);
  const { path: pathname, params } = readRoute();
  document.body.classList.toggle('is-overview', pathname === '/');
  const search = document.querySelector('#national-search');
  const globalForm = searchForm({ value: pathname === '/search' ? params.get('q') || '' : '' });
  search.replaceChildren(globalForm);
  search.classList.toggle('regional-global-search', pathname.startsWith('/r/'));
  if (pathname.startsWith('/r/')) {
    const toggle = element('button', '全國搜尋', { class: 'global-search-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'regional-global-form' });
    globalForm.id = 'regional-global-form';
    toggle.onclick = () => {
      const open = toggle.getAttribute('aria-expanded') === 'false';
      toggle.setAttribute('aria-expanded', String(open));
      if (open) globalForm.querySelector('input').focus();
    };
    search.prepend(toggle);
  }
  document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ params }));
  loading(app, '資料載入中…');
  if (pathname.startsWith('/r/')) {
    const coverage = await json('coverage.json');
    if (!current()) return;
    const region = coverage.regions.find(region => region.code === pathname.slice(3));
    if (!region) {
      replaceRoute('#/', null);
      await renderPage(current, replaceRoute);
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
    const entryData = await json(`regions/${pathname.slice(3)}.json`, 2);
    if (!current()) return;
    loading(app, '學區公告載入中…');
    let summaries = await Promise.all(entryData.rules.map(ref => json(`announcements/${ref.announcementId}.json`)));
    if (!current()) return;
    const entrySummaries = summaries;
    let data = entryData;
    const changed = params.has('gen') && params.get('gen') !== entryData.generation;
    let invalid = false;
    let selectedSchool, schoolIndex, schoolScope, district, exitRegionCode;
    if (params.has('school')) {
      loading(app, '學校資料載入中…');
      const schoolMatches = summaries.flatMap(summary => summary.schools || []).filter(s => s.code === params.get('school'));
      selectedSchool = schoolMatches.find(s => s.level === params.get('color')) || schoolMatches[0];
      invalid = !selectedSchool;
      if (selectedSchool) {
        schoolIndex = await json(`school-districts/${selectedSchool.countyCode}.json`);
        if (!current()) return;
        district = schoolIndex.schools.find(s => s.code === selectedSchool.code && s.level === selectedSchool.level);
        const regions = schoolScopeRegions(district, selectedSchool, coverage);
        const selected = params.get('scope');
        invalid = params.has('scope') && !regions.some(r => r.code === selected);
        if (regions.length && !invalid) {
          if (selectingSchool)
            for (const key of ['v', 'n', 'q', 'audit', 'focus', 'site', 'addr']) params.delete(key);
          schoolScope = { regions, selected, entryRegion: region };
          const visible = selected ? regions.filter(r => r.code === selected) : regions;
          loading(app, '跨區學區地圖載入中…');
          const packages = await Promise.all(visible.map(async town => {
            if (!town.package) throw new Error(`${town.name}的學區資料尚未收錄，無法顯示所選範圍`);
            if (town.code === region.code) return entryData;
            try { return await json(`regions/${town.code}.json`, 2); }
            catch (error) { throw new Error(`${town.name}的學區資料載入失敗：${error.message}`); }
          }));
          if (!current()) return;
          data = combineSchoolRegions(packages, entryData);
          const village = params.get('v') || params.get('site')?.split('~')[1] || params.get('focus')?.split(':')[0];
          exitRegionCode = packages.find(pkg => Object.hasOwn(pkg.villages, village))?.region.code || selected;
          const ids = [...new Set([entryData, ...packages].flatMap(p => p.rules.map(ref => ref.announcementId)))];
          summaries = await Promise.all(ids.map(id => json(`announcements/${id}.json`)));
          if (!current()) return;
          if (selected) district = {
            ...district,
            rows: district.rows.filter(row => row.regionCode === selected),
            unmappedLocalities: district.unmappedLocalities?.filter(item => item.scope?.regionCode === selected),
          };
        }
      }
    } else invalid = params.has('scope');
    invalid ||= invalidRegionSelection(data, params);
    if (invalid) {
      data = entryData;
      summaries = entrySummaries;
      district = schoolScope = undefined;
    }
    const campusMissing = params.has('campus') && (!selectedSchool || (params.get('campus') !== 'main' && !selectedSchool.campuses?.some(campus => campus.id === params.get('campus'))));
    if (campusMissing) params.delete('campus');
    if (invalid) for (const key of [...params.keys()]) params.delete(key);
    replaceRoute(routeURL({ path: pathname, params }));
    app.replaceChildren();
    if (invalid) app.append(element('p', '連結中的項目在目前資料版本找不到', { role: 'status' }));
    if (campusMissing && !invalid) app.append(element('p', '連結中的分校在目前資料版本找不到', { role: 'status' }));
    if (changed) app.append(element('p', '資料已更新，結果可能不同', { role: 'status' }));
    const academicYear = academicYearAt(new Date());
    for (const { announcement: a } of summaries) {
      app.append(element('p', `${academicYearLabel(a)} · 學區公告 ${a.date}`, { class: 'region-version' }));
      if (a.academicYear < academicYear) app.append(element('p', '公告學年度已過期，請向主管機關確認最新公告', { role: 'status' }));
    }
    app.append(element('p', `門牌資料 ${data.sources.addresses.date}`, { class: 'region-version' }));
    const displayParams = new URLSearchParams(params);
    if (!displayParams.has('lens') && displayParams.has('site')) displayParams.set('lens', 'address');
    if (!displayParams.has('color') && selectedSchool && !invalid) displayParams.set('color', selectedSchool.level);
    const update = (patch, options) => {
      if (schoolScope && patch.school) {
        patch = { v: null, n: null, q: null, audit: null, ...patch };
        const nextDistrict = schoolIndex.schools.find(s => s.code === patch.school && (!patch.color || patch.color === s.level));
        if (nextDistrict?.rows.length && !nextDistrict.rows.some(row => row.regionCode === region.code)) {
          const nextSchool = summaries.flatMap(summary => summary.schools).find(s => s.code === patch.school && s.level === nextDistrict.level);
          const town = nextDistrict.rows.find(row => row.regionCode === nextSchool?.regionCode) || nextDistrict.rows[0];
          options = { ...options, schoolRegionCode: town.regionCode };
        }
      }
      changeRegion(patch, { ...options, exitRegionCode });
    };
    document.querySelector('#location-navigation').replaceChildren(breadcrumbs({ coverage, region, data, entryData, summaries, school: invalid ? undefined : selectedSchool, params, update }));
    const controls = regionControls(data, displayParams, update);
    const forms = [searchForm({ value: params.get('q') || '', mode: 'regional' })];
    const view = regionView({ regions: coverage.regions, data, entryData, summaries, params: displayParams, update,
      selectedSchool: invalid ? undefined : selectedSchool, schoolIndex: invalid ? undefined : schoolIndex, schoolScope, district, controls, forms });
    const versions = view.querySelector('.region-edition');
    versions.append(...app.querySelectorAll('.region-version'));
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
    replaceRoute(routeURL({ path: '/', params }));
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
function focusLedgerMap() {
  const map = app.querySelector('.map-stage canvas');
  const result = app.querySelector('[aria-label="選取資訊"] .doorplate');
  if (!map || !result) return;
  result.id = 'map-selected-neighborhood';
  map.tabIndex = -1;
  map.setAttribute('aria-describedby', result.id);
  map.focus({ preventScroll: true });
  map.scrollIntoView({ block: 'start' });
}
function changeRegion(patch, { fromLedger = false, exitRegionCode, schoolRegionCode } = {}) {
  if (fromLedger && patch.focus === readRoute().params.get('focus')) {
    focusLedgerMap();
    return;
  }
  const active = document.activeElement;
  const selectingAddress = Boolean(patch.site && active?.closest('[aria-label="門牌清單"], [aria-label="同點門牌候選"], [aria-label="地圖點選候選"]'));
  const focus = active?.dataset.regionFocus ? {
    key: active.dataset.regionFocus,
    campusChoice: Object.hasOwn(patch, 'campus') && Boolean(active.closest('.school-campus-details')),
    schoolChoice: Object.hasOwn(patch, 'school') && Boolean(active.closest('.region-school-choices')),
    disclosure: active.closest('details[open][data-disclosure]')?.dataset.disclosure,
    scope: active.closest('[aria-label]') === active ? active.parentElement.closest('[aria-label]')?.getAttribute('aria-label') : active.closest('[aria-label]')?.getAttribute('aria-label'),
  } : null;
  updateRoute(patch, () => render(fromLedger ? { ledgerMap: true } : selectingAddress ? { addressAnswer: true } : focus, Boolean(patch.school)), { exitRegionCode, schoolRegionCode });
}
let navigation = 0, disposeRegion;
async function render(focus = null, selectingSchool = false) {
  disposeRegion?.(); disposeRegion = null;
  const sequence = ++navigation;
  let hash = location.hash;
  // The URL changes before the browser dispatches hashchange.
  const current = () => sequence === navigation && hash === location.hash;
  function replaceRoute(url, state = history.state) {
    history.replaceState(state, '', url);
    hash = location.hash;
  }
  try {
    await renderPage(current, replaceRoute, selectingSchool);
    if (current() && focus?.addressAnswer) {
      const answer = app.querySelector('.address-answer');
      const heading = answer?.querySelector('.doorplate, h3') || answer;
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    } else if (current() && focus?.ledgerMap) {
      focusLedgerMap();
    } else if (current() && focus?.ledgerRow) {
      const row = app.querySelector(`[data-ledger-row="${CSS.escape(focus.ledgerRow)}"]`);
      row?.focus();
    } else if (current() && focus?.key) {
      if (focus.disclosure) {
        const disclosure = app.querySelector('details[data-disclosure="' + focus.disclosure + '"]');
        if (disclosure) disclosure.open = true;
      }
      const mobile = matchMedia('(max-width: 860px)').matches;
      if (focus.campusChoice && !mobile) {
        const details = app.querySelector('.school-campus-details');
        if (details) details.open = true;
      }
      const schoolHeading = focus.schoolChoice && !mobile ? app.querySelector('.school-card-heading h3') : null;
      if (schoolHeading) {
        schoolHeading.tabIndex = -1;
        window.scrollTo(0, 0);
        schoolHeading.focus({ preventScroll: true });
      } else {
        const candidates = [...document.querySelectorAll('[data-region-focus]')].filter(node => node.dataset.regionFocus === focus.key);
        const chooser = focus.schoolChoice && mobile ? app.querySelector('.mobile-school-list-toggle') : null;
        const target = chooser || candidates.find(node => node.parentElement.closest('[aria-label]')?.getAttribute('aria-label') === focus.scope) || candidates[0] || app.querySelector('[role=tab][aria-selected=true]') || app.querySelector('.overview-map [role=button]');
        const summary = target?.closest('.selected-school-card details:not([open])')?.querySelector(':scope > summary');
        (summary || target)?.focus();
      }
    }
    if (current()) fitNavigationLists();
    if (current() && matchMedia('(max-width: 860px)').matches && !app.querySelector('table[aria-label="學區里鄰一覽表"]') && app.querySelector('.address-answer')) window.scrollTo(0, 0);
  }
  catch (error) { if (current()) showError(app, error, () => render(focus, selectingSchool)); }
}
addEventListener('hashchange', () => {
  const state = history.state?.districtLedger;
  const row = state?.open && state.returnHash === location.hash && state.returnRow;
  render(row ? { ledgerRow: row } : null);
});
addEventListener('resize', () => fitNavigationLists());
document.fonts.ready.then(() => fitNavigationLists());
render();
