import { backLink, filterList, fitNavigationLists, regionalSchools, uniqueSchools, navigationIcon, navigationRow, navigationGroup } from './navigation-list.js';
import { schoolCard as buildSchoolCard } from './school-card.js';
import { regionButton as button } from './controls.js';
import { createDistrictLedger } from './district-ledger.js';
import { conditionLabel, conditions, sources } from './district-text.js';
import { versions } from './versions.js';
import { regionKeys, auditOptions } from './query-state.js';
import { registrations, parseFocus, neighborhoodRanges } from './region-keys.js';
import { normalize } from './search-text.js';
import { membership, addressResult } from './district-results.js';
import { districtKinds, districtLegend } from './district-style.js';
import { doorplate } from './doorplate.js';
import { regionMap, schoolColor } from './region-map.js';
import { element } from './controls.js';
const levels = [
  ['primary', '國小'],
  ['junior', '國中'],
];
const kinds = districtKinds;
const rowCache = new WeakMap();
const number = (value) => value.toLocaleString('zh-TW');

function addressRows(data) {
  if (rowCache.has(data)) return rowCache.get(data);
  const rows = [];
  for (const { positionKey, site, registration, villageCode, neighborhood } of registrations(data)) {
      for (const [key, records] of Object.entries(registration.addresses)) {
        const address = key.slice(site.length + 1);
        rows.push({
          positionKey,
          site,
          key,
          address,
          records,
          villageCode,
          neighborhood: +neighborhood,
          registration,
        });
      }
  }
  rowCache.set(data, rows);
  return rows;
}
function resultView(result, schoolLink, foldSources = false) {
  const node = resultContent(result, schoolLink, !foldSources);
  if (foldSources) {
    const originals = sources(result);
    if (originals.length) {
      const evidence = element('details');
      evidence.append(element('summary', typeof foldSources === 'string' ? foldSources : '公告原文'));
      for (const source of originals) evidence.append(sourceParagraph(source));
      node.append(evidence);
    }
  }
  return node;
}
function sourceParagraph(source) {
  return element('p', `${source.sourceText}（${source.announcementId} 第 ${source.page} 頁 ${source.rowId}）`);
}
function resultContent(result, schoolLink, inlineSources) {
  const node = element('div');
  const heading = element('p');
  heading.append(
    element('span', kinds[result.kind], {
      class: `district-badge district-${result.kind}`,
    }),
    document.createTextNode(schoolLink && result.schools.length && !result.branches?.length ? ' · ' : ` · ${result.label || '公告未載明'}`),
  );
  const linkedNames = [];
  if (schoolLink && !result.branches?.length) for (const code of result.schools) {
    const link = schoolLink(code);
    linkedNames.push(link.textContent);
    heading.append(link);
  }
  node.append(heading);
  // Labels can include branch-campus names or other wording beyond school names.
  if (linkedNames.length && result.label && result.label !== linkedNames.join('、'))
    node.append(element('p', result.label));
  for (const branch of result.branches || []) {
    node.append(
      element(
        'p',
        `${conditionLabel(branch.condition)}：${branch.result.label || '公告未載明'}`,
      ),
    );
    node.append(resultContent(branch.result, schoolLink, inlineSources));
  }
  if (inlineSources) for (const source of result.sources || []) node.append(sourceParagraph(source));
  return node;
}
export function regionView({
  regions,
  data,
  entryData = data,
  summaries,
  params,
  update,
  selectedSchool,
  schoolIndex,
  district: scopedDistrict,
  schoolScope,
  controls,
  forms,
}) {
  const root = element('section', '', { 'aria-label': '區域查詢' });
  const lens = params.get('lens') || 'school';
  const source = data.sources.neighborhoods;
  const rows = addressRows(data);
  let query = normalize(params.get('q') || '');
  for (const prefix of [data.region.countyName, data.region.name])
    if (query.startsWith(prefix)) query = query.slice(prefix.length);
  const schools = uniqueSchools(summaries);
  const school = selectedSchool;
  const district = scopedDistrict ?? schoolIndex?.schools.find(
    (s) => s.code === school?.code && s.level === school?.level,
  );
  const scopedRows = rows.filter(
    (row) =>
      (!params.get('v') || params.get('v') === row.villageCode) &&
      (!params.get('n') || +params.get('n') === row.neighborhood) &&
      (!query ||
        normalize(data.villages[row.villageCode].name + row.address).includes(
          query,
        )) &&
      (!school ||
        membership(addressResult(data, row, school.level), school.code)),
  );
  const audit = +params.get('audit');
  const matches = audit ? scopedRows.filter(row => row.registration.flags & audit) : scopedRows;
  const resultCount = element(
    'p',
    `${number(matches.reduce((sum, row) => sum + row.records, 0))} 筆門牌 · ${number(new Set(matches.map((row) => row.positionKey)).size)} 個位置`,
  );
  if (!school) root.append(resultCount);
  const map = regionMap(
    data,
    matches,
    params,
    schools,
    school,
    (row, level) => addressResult(data, row, level),
    patch => update({ ...(patch.school ? { lens: 'school' } : patch.site ? { lens: 'address' } : {}), ...patch }),
    schoolScope,
  );
  map.node.querySelector('.data-legend').after(districtLegend());
  if (school) {
    map.node.classList.add('selected-school-map');
    map.node.querySelector('.district-legend').after(resultCount);
  }
  const crossTown = schoolScope?.regions.length > 1;
  let scopeSelector;
  if (crossTown) {
    const selector = element('div', '', { role: 'group', 'aria-label': '學區顯示範圍', class: 'school-scope-selector' });
    selector.append(element('strong', '範圍'));
    const options = [{ code: null, name: '全部學區' }, ...schoolScope.regions];
    for (const { code, name } of options) {
      const hasSite = school.campuses?.find(campus => campus.id === 'main')?.site || school.site;
      const label = code === school.regionCode ? name + (hasSite ? '（校址）' : '（校址未定位）') : name;
      const choice = button(label, () => update({
        scope: code, v: null, n: null, q: null, site: null, addr: null, focus: null, audit: null, campus: null,
      }));
      choice.setAttribute('aria-pressed', String(code === schoolScope.selected));
      selector.append(choice);
    }
    scopeSelector = selector;
    if (!['nei', school.level === 'junior' ? 'primary' : 'junior'].includes(params.get('color'))) {
      map.node.querySelector('.data-legend').append(element('span', '一般學區為單色，自由學區為斜紋', { class: 'scope-fill-legend' }));
    }
  }
  root.append(map.node);

  const scope = element('div', '', {
    class: 'scope',
    'aria-label': '目前條件',
  });
  for (const [key, label] of [
    ['v', data.villages[params.get('v')]?.name],
    ['n', params.get('n') + ' 鄰'],
    ['q', params.get('q')],
    ['audit', auditOptions(data).find(([flag]) => flag === +params.get('audit'))?.[1] || '核對篩選'],
  ]) {
    if (params.get(key) && params.get(key) !== '0')
      scope.append(
        button(`移除條件：${label}`, () =>
          update(key === 'v' ? { v: null, n: null } : { [key]: null }),
        ),
      );
  }
  scope.append(
    button('重設區域查詢', () => {
      map.fit();
      update(
        Object.fromEntries(
          regionKeys.map((key) => [key, null]),
        ),
      );
    }),
  );
  map.node.prepend(scope);
  const mapDetails = element('details', '', { class: 'map-disclosure', 'data-disclosure': 'map' });
  const mapSummary = element('summary', '圖層與圖例');
  mapSummary.prepend(navigationIcon('layers'));
  mapDetails.append(mapSummary);
  const closeSettings = event => {
    if (!mapDetails.open || mapDetails.contains(event.target)) return;
    mapDetails.open = false;
  };
  document.addEventListener('click', closeSettings);
  mapDetails.onkeydown = event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    mapDetails.open = false;
    mapSummary.focus();
  };
  root.dispose = () => {
    document.removeEventListener('click', closeSettings);
    map.dispose();
  };
  const mapSettings = element('div', '', { class: 'map-settings' });
  mapDetails.append(mapSettings);
  mapSettings.append(controls.color, controls.layers, map.node.querySelector('.district-legend'));
  const dataLegend = map.node.querySelector('.data-legend');
  const symbols = element('div', '', { class: 'data-legend', role: 'group', 'aria-label': '地圖符號' });
  symbols.append(...[...dataLegend.children].slice(3).filter(item => !item.classList.contains('scope-fill-legend')));
  mapSettings.append(symbols);
  if (source) {
    dataLegend.append(element('span', '學區依門牌登記。版本不同，鄰別調整可能造成差異。'));
    if (school) dataLegend.append(element('span', '外框由官方鄰界組成，僅示意學區，非官方學區界線。'));
    mapSettings.append(element('p', '多鄰共用一個圖形，學區不同時加灰色條紋。無門牌的獨立單位以淺灰底顯示。'));
  }
  mapSettings.append(
    element(
      'p',
      params.get('color') === 'nei'
        ? '鄰別著色：同鄰同色'
        : `${params.get('color') === 'junior' ? '國中' : '國小'}學區著色 · 自由學區為斜紋，依學生條件為水平條紋，待核對加灰色條紋`,
    ),
  );
  const conditionLabels = new Set();
  const colorLevel = params.get('color') === 'junior' ? 'junior' : 'primary';
  for (const row of matches) {
    const result = addressResult(data, row, colorLevel);
    if (result.kind === 'byStudent' || result.kind === 'pending')
      conditionLabels.add(
        `${kinds[result.kind]}：${conditions(result) || result.label || '公告未載明'}`,
      );
  }
  for (const label of conditionLabels)
    mapSettings.append(element('p', label, { class: 'map-condition' }));
  if (params.get('color') !== 'nei') {
    const level = params.get('color') || 'primary',
      legend = element('div', '', {
        role: 'group',
        'aria-label': `${level === 'junior' ? '國中' : '國小'}學區色票`,
      });
    for (const s of schools.filter(
      (s) => s.level === level && data.schoolCodes.includes(s.code),
    )) {
      const choice = button(s.shortName, () => update({ school: s.code, lens: 'school' }));
      choice.setAttribute('aria-label', s.shortName);
      choice.setAttribute('aria-pressed', String(s.code === school?.code));
      choice.style.borderLeft = `8px solid ${schoolColor(s.code)}`;
      legend.append(choice);
    }
    mapSettings.append(legend);
  }
  const schoolList = element('section', '', {
    role: 'region',
    'aria-label': '區域學校',
  });
  schoolList.className = 'hierarchical-list' + ((params.get('lens') || 'school') === 'school' ? ' active-navigation-list' : '');
  const schoolListId = 'region-school-choices';
  const schoolChoices = element('div', '', { id: schoolListId, class: 'region-school-choices' });
  if (school) {
    schoolList.classList.add('selected-school-list');
    const chooser = button('更換學校', () => {
      const expanded = schoolList.classList.toggle('school-list-expanded');
      chooser.setAttribute('aria-expanded', String(expanded));
      if (expanded) {
        fitNavigationLists(schoolList);
        schoolList.querySelector('input').focus();
      }
    });
    chooser.className = 'mobile-school-list-toggle';
    chooser.setAttribute('aria-label', '更換學校');
    chooser.setAttribute('aria-expanded', 'false');
    chooser.setAttribute('aria-controls', schoolListId);
    schoolList.append(chooser);
  }
  const localSchools = regionalSchools(entryData, summaries);
  const schoolGroups = levels.map(([level, label]) => navigationGroup(label,
    localSchools.filter(s => s.level === level).map(s => navigationRow({
      label: s.shortName, detail: `${s.neighborhoods} 里鄰`, selected: s.code === school?.code,
      action: () => update({ school: s.code, color: s.level }), focusKey: s.shortName, pressed: true, className: 'school-choice',
    })),
  ));
  const schoolFilter = filterList('篩選學校', schoolGroups);
  schoolChoices.append(schoolFilter);
  const optionalSchools = optionalEntries(summaries);
  if (optionalSchools.size) {
    const optionalList = element('details');
    const jurisdiction = data.region.countyName.endsWith('市') ? '全市' : '全縣';
    optionalList.append(element('summary', `${jurisdiction}可自由轉入的學校`));
    for (const s of optionalSchools.values()) {
      const choice = button(s.label, () => update({ school: s.schoolCode, color: s.level }));
      choice.dataset.regionFocus = s.label;
      optionalList.append(choice, element('p', s.sourceText));
    }
    schoolChoices.append(optionalList);
  }
  schoolList.append(schoolChoices);

  if (school) {
    scope.append(
      button(`移除條件：${school.shortName}學區`, () =>
        update({ school: null }),
      ),
    );
    const showRange = button('查看學區地圖範圍', () => {
      const filters = ['v', 'n', 'q', 'audit', 'site', 'addr', 'focus', 'campus'];
      if (filters.some(key => params.has(key))) {
        update(Object.fromEntries(filters.map(key => [key, null])));
      } else map.fit();
    });
    mapSettings.prepend(showRange);
  }
  const districtLedger = createDistrictLedger({
    regions, data, summaries, school, district, schoolIndex, schoolScope, params, update, resultView, levelControl: controls.ledger,
  });
  const { showLedger, downloadLedger } = districtLedger;
  const schoolCard = school && buildSchoolCard({
    data, summaries, school, schoolScope, params, focusSite: map.focusSite, district, optionalSchools, update, showLedger, downloadLedger,
  });
  root.append(districtLedger.node);
  const list = element('div', '', { 'aria-label': '門牌清單' });
  const showAddresses = lens === 'address' || (lens === 'audit' && audit && audit < 128);
  for (const row of showAddresses ? matches.slice(0, 100) : []) {
    const candidate = button(
      `${data.villages[row.villageCode].name} ${row.address}`,
      () => update({ lens: 'address', site: row.site, addr: row.address, focus: null }),
    );
    candidate.setAttribute('aria-label', candidate.textContent);
    candidate.append(navigationIcon('next'));
    candidate.setAttribute(
      'aria-pressed',
      String(
        row.site === params.get('site') && row.address === params.get('addr'),
      ),
    );
    list.append(candidate);
  }
  const exclusions = query ? (data.sourceExclusions?.records || []).filter(record =>
    normalize(record.fields.village + record.address).includes(query) &&
    (!params.get('v') || normalize(data.villages[params.get('v')].name) === normalize(record.fields.village)),
  ) : [];
  for (const record of exclusions) {
    const disclosure = element('article');
    disclosure.append(element('h4', record.fields.village + record.address),
      element('p', record.reason), element('p', `來源排除 ${record.actualCount} 筆；不判定學區`));
    list.append(disclosure);
  }
  if (!matches.length && !exclusions.length) list.append(element('p', '查無已收錄的門牌'));
  if (matches.length > 100)
    list.append(
      element(
        'p',
        `先顯示 100 個門牌鍵，請縮小查詢範圍（共 ${number(matches.length)} 個門牌鍵）。`,
      ),
    );

  const selected = matches.find(
    (row) =>
      row.site === params.get('site') &&
      (!params.get('addr') || row.address === params.get('addr')),
  );
  const needsCandidate = selected && !params.get('addr') && matches.some(row => row.positionKey === selected.positionKey && row.key !== selected.key);
  if (selected && lens === 'address') {
    const card = element('section', '', {
      role: 'region',
      'aria-label': '門牌答案',
    });
    card.append(
      doorplate(
        `${data.villages[selected.villageCode].name}第 ${selected.neighborhood} 鄰`,
        selected.address,
      ),
      element(
        'p',
        `門牌登記：${data.villages[selected.villageCode].name}第 ${selected.neighborhood} 鄰`,
      ),
    );
    for (const [level, label] of levels) {
      const result = addressResult(data, selected, level);
      const neighborhood = data.districts[`${selected.villageCode}/${selected.neighborhood}`][level];
      if (neighborhood.kind === 'byAddress') {
        const branchId = data.addressDistricts[selected.key][level];
        const branch = neighborhood.branches.find(item => item.id === branchId);
        const match = conditionLabel(branch.condition);
        card.append(element('p', label + '依門牌判定' + (match ? ' · ' + match : ''), {
          class: 'district-badge district-byAddress',
        }));
      }
      const row = element('div', '', { class: 'answer-district-row' });
      const actions = schoolActions(result, level, schools, update);
      actions.className = 'answer-desktop-actions';
      row.append(element('h4', label), resultView(result, code => button(
        schools.find(s => s.code === code && s.level === level)?.shortName || code,
        () => update(fullSchoolScope(code, level)),
      ), label + '公告原文'), actions);
      card.append(row);
    }
    const flags = auditOptions(data)
      .filter(([flag]) => selected.registration.flags & flag)
      .map(([, label]) => label);
    if (flags.length)
      card.append(element('p', `核對標記：${flags.join('、')}`));
    card.append(versions(data, summaries));
    const primarySchools = new Set(
      levels.flatMap(([level]) =>
        addressResult(data, selected, level).schools.map(
          (code) => `${level}/${code}`,
        ),
      ),
    );
    const optional = new Map(
      [...optionalEntries(summaries)].filter(
        ([key]) => !primarySchools.has(key),
      ),
    );
    if (optional.size) {
      const choices = element('details');
      choices.append(
        element('summary', `另有 ${optional.size} 所學校可自由轉入`),
      );
      for (const s of optional.values())
        choices.append(element('p', `${s.label} · ${s.sourceText}`));
      card.append(choices);
    }
    if (selected.registration.officialAtPoint)
      card.append(element('p', '官方圖落點 · ' + selected.registration.officialAtPoint.map(key => {
        const [v, ns] = key.split(':');
        return (data.villages[v]?.name || v) + ' ' + neighborhoodRanges(ns.split(',').map(Number)) + ' 鄰';
      }).join('、')));
    card.append(element('p', source ? '依門牌登記里鄰判讀學區，官方鄰界僅供核對。' : '官方里界：實線 · 鄰別：門牌登記 · 色塊：推估鄰界，非官方界線'));
    card.append(element('p', '實際入學與總量管制以主管機關與學校公告為準'));
    const candidates = matches.filter(
      (row) => row.positionKey === selected.positionKey,
    );
    if (candidates.length > 1) {
      const group = element('div', '', {
        role: 'group',
        'aria-label': '同點門牌候選',
      });
      for (const row of candidates) {
        const b = button(
          `${data.villages[row.villageCode].name} ${row.address} · 第 ${row.neighborhood} 鄰 · ${levels.map(([level, label]) => label + ' ' + addressResult(data, row, level).label).join(' · ')}`,
          () => update({ site: row.site, addr: row.address, focus: null }),
        );
        b.setAttribute('aria-label', b.textContent);
        b.setAttribute(
          'aria-pressed',
          String(
            params.get('addr') === row.address &&
              params.get('site') === row.site,
          ),
        );
        group.append(b);
      }
      if (needsCandidate)
        card.replaceChildren(element('h3', '請選擇同點門牌'));
      card.prepend(group);
    }
    root.append(card);
  }
  if (params.get('focus')) {
    const { villageCode: code, neighborhoods } = parseFocus(params.get('focus'));
    const card = element('section', '', {
      role: 'region',
      'aria-label': '選取資訊',
    });
    if (source) {
      const village = data.villages[code];
      const units = village.officialUnits.filter(u => u.numbers.some(n => neighborhoods.includes(String(n))));
      const ranges = units.map(u => neighborhoodRanges(u.numbers)).join('、');
      card.append(doorplate(
        village.name + ' ' + (ranges || neighborhoodRanges(neighborhoods.map(Number))) + ' 鄰',
        units.length ? `${source.agency}官方鄰界 ${source.date}` : '登記鄰無官方圖',
        units.length ? '官方鄰界' : '門牌登記'));
      if (units.some(u => u.numbers.length > 1))
        card.append(element('p', '合併鄰共用圖形，請分鄰查閱公告。'));
      for (const n of neighborhoods)
        if (!units.some(u => u.numbers.includes(+n))) card.append(element('p', n + ' 鄰無官方圖'));
    } else card.append(
      doorplate(
        `推估鄰別：${data.villages[code].name} ${neighborhoods.join('、')} 鄰`,
        '推估鄰界，非官方界線',
        '推估鄰別',
      ),
    );
    const results = element('div');
    function showNeighborhood(n) {
      results.replaceChildren();
      if (!data.districts[code + '/' + n]) {
        results.append(element('p', n + ' 鄰無門牌紀錄，未依圖形推定學區。'));
        return;
      }
      for (const [level, label] of levels) {
        const result = data.districts[`${code}/${n}`][level];
        results.append(
          element('h4', `${n} 鄰 ${label}`),
          resultView(result, undefined, true),
          schoolActions(result, level, schools, update),
        );
      }
    }
    if (neighborhoods.length > 1) {
      const label = element('label', '查看鄰別公告 ');
      const select = element('select', '', { 'aria-label': '查看鄰別公告' });
      for (const n of neighborhoods) select.add(new Option(n + ' 鄰', n));
      select.onchange = () => showNeighborhood(select.value);
      label.append(select);
      card.append(label);
    }
    showNeighborhood(neighborhoods[0]);
    card.append(results);
    root.append(card);
  }
  const workspace = element('div', '', { class: 'region-workspace' });
  const sidebar = element('aside', '', { class: 'region-sidebar' });
  const header = element('div', '', { class: 'region-heading' });
  header.append(backLink(data.region.countyName, '#/?county=' + data.region.countyCode),
    element('h2', crossTown && !schoolScope.selected ? school.shortName + ' · 全部學區' : data.region.name), element('div', '', { class: 'region-edition' }),
    button('里鄰明細', showLedger));
  if (scopeSelector) header.append(scopeSelector);
  root.prepend(header);
  const mapArea = element('div', '', { class: 'region-map-area' });
  const { tabs, village: villageControl, neighborhood: neighborhoodControl,
    audit: auditControl } = controls;
  const queryControls = element('div', '', { class: 'region-query-controls' });
  const panel = element('div', '', { class: 'task-panel', role: 'tabpanel', id: 'region-panel',
    'aria-labelledby': 'region-lens-' + lens });
  const advanced = element('details', '', { class: 'advanced-filters', 'data-disclosure': 'advanced' });
  const advancedSummary = element('summary', '進階條件');
  advancedSummary.prepend(navigationIcon('filters'));
  advanced.append(advancedSummary);
  if (lens !== 'address') advanced.append(...forms);
  advanced.append(villageControl, neighborhoodControl);
  advanced.append(auditControl);
  queryControls.append(tabs);
  sidebar.append(queryControls, panel);
  const titles = { school: '選擇學校', address: '查詢門牌', area: '選擇村里', audit: '核對清單' };
  if (!(school && lens === 'school')) panel.append(element('h3', titles[lens], { class: 'task-heading' }));
  if (lens === 'address') panel.append(...forms);
  if (lens === 'audit') panel.append(auditView(data, scopedRows, update, params, district));
  const toolbar = map.node.querySelector('.map-view-controls');
  for (const [index, icon] of ['plus', 'minus'].entries()) {
    const control = toolbar.children[index];
    control.setAttribute('aria-label', control.textContent);
    control.title = control.textContent;
    control.replaceChildren(navigationIcon(icon));
  }
  toolbar.prepend(element('h3', '學區地圖'));
  toolbar.append(mapDetails);
  const reset = scope.querySelector('[data-region-focus="重設區域查詢"]');
  mapSettings.append(reset);
  if (selected && lens !== 'address') {
    scope.append(button('查看門牌答案：' + selected.address, () => update({ lens: 'address' })));
  }
  if (scope.childElementCount) map.node.querySelector('.map-stage').after(scope);
  else scope.remove();
  map.node.append(dataLegend, resultCount);
  const answer = root.querySelector('[aria-label="門牌答案"]');
  const selection = root.querySelector('[aria-label="選取資訊"]');
  if (lens === 'area') {
    const villageList = element('section', '', { 'aria-label': '區域村里', class: 'hierarchical-list active-navigation-list' });
    const rows = Object.values(data.villages).map(v => {
      const row = navigationRow({ label: v.name, detail: `${v.neighborhoods.length} 鄰`, selected: params.get('v') === v.code,
        action: () => update({ v: v.code, n: null }), focusKey: v.name, pressed: true });
      if (params.get('v') === v.code) {
        const neighbors = element('div', '', { role: 'group', 'aria-label': v.name + '鄰別', class: 'neighborhood-choices' });
        neighbors.append(element('h3', v.name + '鄰別'));
        for (const n of v.neighborhoods) {
          const choice = button(n.number + ' 鄰', () => update({ n: String(n.number) }));
          choice.setAttribute('aria-label', n.number + ' 鄰');
          choice.setAttribute('aria-pressed', String(params.get('n') === String(n.number)));
          if (params.get('n') === String(n.number)) choice.prepend(navigationIcon('check'));
          neighbors.append(choice);
        }
        if (params.has('n')) {
          neighbors.classList.add('selected-neighborhood');
          const change = button('更換鄰別', () => {
            const open = neighbors.classList.toggle('choosing-neighborhood');
            change.setAttribute('aria-expanded', String(open));
          });
          change.className = 'change-neighborhood';
          change.setAttribute('aria-expanded', 'false');
          neighbors.append(change);
        }
        row.append(neighbors);
      }
      return row;
    });
    if (params.has('v')) {
      villageList.classList.add('village-picked');
      const chooser = button('更換村里', () => {
        const open = villageList.classList.toggle('choosing-village');
        chooser.setAttribute('aria-expanded', String(open));
        if (open) villageList.querySelector('input').focus();
      });
      chooser.className = 'village-chooser';
      chooser.setAttribute('aria-expanded', 'false');
      villageList.append(chooser);
    }
    villageList.append(filterList('篩選村里', rows));
    if (params.has('n')) {
      const village = data.villages[params.get('v')];
      const n = params.get('n');
      const results = data.districts[`${village.code}/${n}`];
      const answer = element('section', '', { role: 'region', 'aria-label': '該鄰公告學區', class: 'neighborhood-answer' });
      answer.append(element('h3', `${village.name}第 ${n} 鄰公告學區`));
      const evidence = element('details');
      evidence.append(element('summary', '公告原文'));
      for (const [level, label] of levels) {
        const result = results[level];
        const row = element('div', '', { class: 'neighborhood-answer-row' });
        row.append(element('h4', label), element('span', result.label || '公告未載明'));
        if (result.kind !== 'single' && !result.label?.includes(kinds[result.kind]))
          row.append(element('span', kinds[result.kind], { class: 'district-badge district-' + result.kind }));
        const detail = conditions(result);
        if (detail && !result.label?.includes(detail)) {
          if (detail.length > 100 || result.branches?.length > 2) {
            const branchDetails = element('details');
            branchDetails.append(element('summary', label + '分校條件'), element('p', detail));
            row.append(branchDetails);
          } else row.append(element('p', detail));
        }
        answer.append(row);
        for (const source of sources(result))
          evidence.append(element('p', `${label} · ${source.sourceText}（${source.announcementId} 第 ${source.page} 頁 ${source.rowId}）`));
      }
      if (evidence.childElementCount > 1) answer.append(evidence);
      answer.append(button('查本鄰門牌', () => update({ lens: 'address' })));
      panel.append(answer);
    }
    panel.append(villageList);
  }
  if (lens === 'school') {
    if (schoolCard) {
      const chooser = schoolList.querySelector('.mobile-school-list-toggle');
      schoolCard.querySelector('.school-card-heading').append(chooser);
      panel.append(schoolCard);
    }
    panel.append(schoolList);
  }
  if (showAddresses) {
    if (lens === 'audit') panel.append(element('h4', '符合核對條件的門牌'));
    if (['q', 'v', 'n', 'school', 'audit', 'site'].some(key => params.has(key))) panel.append(list);
    else {
      const browse = element('details', '', { class: 'browse-addresses', 'data-disclosure': 'addresses' });
      browse.append(element('summary', '瀏覽本區門牌'), list);
      panel.append(browse);
    }
  }
  panel.append(advanced);
  mapArea.append(map.node);
  if (answer) {
    const summary = button(needsCandidate ? '展開同點門牌候選' : `展開門牌答案：${data.villages[selected.villageCode].name} ${selected.address}`, () => {
      answer.classList.remove('answer-collapsed');
      summary.hidden = true;
      back.focus();
    });
    summary.className = 'mobile-answer-summary';
    summary.hidden = true;
    const back = button('回到地圖', () => {
      answer.classList.add('answer-collapsed');
      summary.hidden = false;
      summary.focus();
      map.node.scrollIntoView({ block: 'start' });
    });
    back.className = 'mobile-answer-back';
    answer.prepend(back);
    const actions = element('div', '', { class: 'mobile-answer-actions' });
    const schoolChoices = element('div', '', { role: 'group', 'aria-label': '選擇學校學區', class: 'mobile-school-choices' });
    schoolChoices.hidden = true;
    for (const [level, label] of levels) {
      const result = addressResult(data, selected, level);
      if (!result.schools.length) continue;
      schoolChoices.append(element('h4', label));
      appendSchoolChoices(schoolChoices, result, level, schools, update);
    }
    const primary = addressResult(data, selected, 'primary');
    const primarySchool = primary.kind === 'single' && primary.schools.length === 1 ? schools.find(s => s.code === primary.schools[0] && s.level === 'primary') : null;
    const showDistrict = button(primarySchool ? `看${primarySchool.shortName}學區` : '看學區地圖', () => {
      if (primarySchool) update(fullSchoolScope(primarySchool.code, 'primary'));
      else {
        schoolChoices.hidden = false;
        showDistrict.setAttribute('aria-expanded', 'true');
        schoolChoices.querySelector('button')?.focus();
        schoolChoices.scrollIntoView({ block: 'nearest' });
      }
    });
    showDistrict.className = 'primary-action';
    if (!primarySchool) showDistrict.setAttribute('aria-expanded', 'false');
    const showAnswerLedger = button('學區里鄰一覽表', () => {
      answer.classList.add('answer-collapsed');
      summary.hidden = false;
      showLedger(summary);
    });
    actions.append(showDistrict, showAnswerLedger);
    if (!needsCandidate) answer.append(actions, schoolChoices);
    answer.classList.add('address-answer');
    if (lens === 'address') list.before(answer);
    else mapArea.append(answer);
    mapArea.append(summary);
  }
  if (selection) mapArea.append(selection);
  workspace.append(sidebar, mapArea);
  root.insertBefore(workspace, districtLedger.node);
  const mobileVersions = versions(data, summaries, false);
  mobileVersions.classList.add('mobile-region-versions');
  root.append(mobileVersions);
  return root;
}

function fullSchoolScope(code, level) {
  return { lens: 'school', school: code, color: level, q: null, v: null, n: null, audit: null, site: null, addr: null, focus: null };
}
function appendSchoolChoices(parent, result, level, schools, update) {
  parent.append(element('span', kinds[result.kind], { class: `district-badge district-${result.kind}` }));
  if (result.branches?.length) {
    for (const branch of result.branches) {
      if (!branch.result.schools.length) continue;
      parent.append(element('p', conditionLabel(branch.condition)));
      appendSchoolChoices(parent, branch.result, level, schools, update);
    }
    return;
  }
  for (const code of result.schools) parent.append(button(
    schools.find(s => s.code === code && s.level === level)?.shortName || code,
    () => update(fullSchoolScope(code, level)),
  ));
}

function schoolActions(result, level, schools, update) {
  const node = element('div');
  for (const code of result.schools) {
    const school = schools.find((s) => s.code === code && s.level === level);
    node.append(
      button(`查看${school?.shortName || code}學區`, () =>
        update(fullSchoolScope(code, level)),
      ),
    );
  }
  return node;
}

function auditView(data, rows, update, params, district) {
  const node = element('section', '', {
    role: 'region',
    'aria-label': '核對清單',
  });
  const anomalies = element('details', '', { 'data-disclosure': 'anomalies' });
  const official = data.neighborhoodSource === 'official';
  const missing = official ? '無官方鄰界' : '無推估色塊';
  anomalies.append(element('summary', missing + '與待核對里鄰'));
  for (const [flag, label] of auditOptions(data)) {
    if (flag >= 128) continue;
    const count = new Set(
      rows
        .filter((row) => row.registration.flags & flag)
        .map((row) => row.positionKey),
    ).size;
    let detail = '';
    if (flag >= 16) {
      const selected = rows.filter(r => r.registration.flags & flag);
      detail = ' · ' + number(selected.reduce((sum, r) => sum + r.records, 0)) + ' 筆';
      if (flag === 64) detail += ' · ' + new Set(selected.map(r => r.villageCode + '/' + r.neighborhood)).size + ' 鄰';
    }
    const filter = button(`${label}：${number(count)} 個位置${detail}`, () =>
      update({ audit: +params.get('audit') === flag ? null : String(flag) }));
    filter.setAttribute('aria-pressed', String(+params.get('audit') === flag));
    node.append(filter);
  }
  if (official) {
    const empty = Object.values(data.villages).flatMap(v => v.officialUnits.flatMap(u =>
      u.numbers.filter(n => !data.districts[v.code + '/' + n]).map(n => [v, n])));
    const overlaps = data.audit.overlaps;
    const area = overlaps.reduce((sum, o) => sum + o.area, 0);
    const audit = +params.get('audit');
    node.append(element('p', '以下按載入區域全圖統計，選取時清除門牌與村里篩選。'));
    for (const [flag, text] of [[128, `官方有圖無門牌 · ${empty.length} 鄰`],
      [256, `官方鄰界重疊 · ${overlaps.length} 處 · ${area.toFixed(6)} m²`]]) {
      const filter = button(text, () => update({ audit: audit === flag ? null : String(flag), v: null, n: null, q: null }));
      filter.setAttribute('aria-pressed', String(audit === flag));
      node.append(filter);
    }
    if (audit === 128) for (const [v, n] of empty)
      node.append(button(`定位無門牌 · ${v.name} ${n} 鄰`, () => update({ focus: v.code + ':' + n })));
    if (audit === 256) {
      node.append(element('p', '紫色圈標示重疊位置，圈的大小不代表面積。'));
      for (const o of overlaps) {
        const keys = o.members.map(m => m.split(':'));
        const [code, n] = keys.find(([v]) => data.villages[v]);
        const names = keys.map(([v, n]) => (data.villages[v]?.name || v) + n + '鄰');
        node.append(button(names.join('、') + ' · ' + o.area.toPrecision(4) + ' m²',
          () => update({ focus: code + ':' + n })));
      }
    }
  }
  for (const [level, label] of levels) {
    const count = rows
      .filter(
        (row) =>
          data.districts[`${row.villageCode}/${row.neighborhood}`][level]
            .kind === 'byAddress' &&
          addressResult(data, row, level).kind === 'pending',
      )
      .reduce((sum, row) => sum + row.records, 0);
    node.append(
      element('p', `依門牌判定落入待核對：${label} ${number(count)} 筆`),
    );
  }
  const covered = district && new Set(district.rows.map(row => row.villageCode + '/' + row.neighborhood));
  for (const village of Object.values(data.villages))
    for (const n of village.neighborhoods) {
      if (covered && !covered.has(village.code + '/' + n.number)) continue;
      if ((params.has('v') && village.code !== params.get('v')) || (params.has('n') && String(n.number) !== params.get('n'))) continue;
      const pair = data.districts[`${village.code}/${n.number}`];
      const pending = levels.filter(
        ([level]) =>
          pair[level].kind === 'pending' ||
          pair[level].branches?.some((b) => b.result.kind === 'pending'),
      );
      if (!n.painted || pending.length) {
        const entry = element(
          'p',
          `${!n.painted ? missing + ' · ' : ''}${pending.map(([level, label]) => label + ' ' + pair[level].label).join(' · ')}`,
        );
        entry.prepend(
          button(`查看${village.name}第 ${n.number} 鄰`, () =>
            update({ v: village.code, n: String(n.number), lens: 'audit' }),
          ),
        );
        anomalies.append(entry);
      }
    }
  node.append(anomalies);
  const unmapped = element('details');
  unmapped.append(element('summary', '對不到村里的公告範圍'));
  node.append(unmapped);
  const unmappedLocalities = (district || data).unmappedLocalities || [];
  for (const item of unmappedLocalities)
    unmapped.append(
      element('p', `${item.sourceText}（第 ${item.page} 頁 ${item.rowId}）`),
    );
  if (!unmappedLocalities.length) unmapped.append(element('p', '無'));
  return node;
}

function optionalEntries(summaries) {
  const entries = new Map();
  for (const item of summaries.flatMap(
    (summary) => summary.optionalSchools || [],
  )) {
    const key = `${item.level}/${item.schoolCode}`;
    if (!entries.has(key)) entries.set(key, { ...item, texts: [] });
    const entry = entries.get(key);
    if (!entry.texts.includes(item.sourceText))
      entry.texts.push(item.sourceText);
    entry.sourceText = entry.texts.join('｜');
  }
  return entries;
}
