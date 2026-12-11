import { backLink, filterList, regionalSchools, navigationIcon } from './navigation-list.js';
import { schoolCard as buildSchoolCard, coverageLink } from './school-card.js';
import { regionButton as button } from './controls.js';
import { downloadCSV, csvFilename } from './region-csv.js';
import { ledgerResult, conditionLabel, conditions } from './district-text.js';
import { versions } from './versions.js';
import { regionKeys, auditFlags } from './query-state.js';
import { registrations, parseFocus } from './region-keys.js';
import { normalize } from './search-text.js';
import { membership, addressResult } from './district-results.js';
import { districtKinds, districtLegend } from './district-style.js';
import { doorplate } from './doorplate.js';
import { regionMap, schoolColor } from './region-map.js';
import { element, labelTableColumns } from './controls.js';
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
function resultView(result, schoolLink) {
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
    node.append(resultView(branch.result, schoolLink));
  }
  for (const source of result.sources || [])
    node.append(
      element(
        'p',
        `${source.sourceText}（${source.announcementId} 第 ${source.page} 頁 ${source.rowId}）`,
      ),
    );
  return node;
}
export function regionView({
  data,
  summaries,
  params,
  update,
  selectedSchool,
  schoolIndex,
  controls,
  forms,
}) {
  const root = element('section', '', { 'aria-label': '區域查詢' });
  const rows = addressRows(data);
  let query = normalize(params.get('q') || '');
  for (const prefix of [data.region.countyName, data.region.name])
    if (query.startsWith(prefix)) query = query.slice(prefix.length);
  const schools = summaries.flatMap((summary) => summary.schools || []);
  const school = selectedSchool;
  const district = schoolIndex?.schools.find(
    (s) => s.code === school?.code && s.level === school?.level,
  );
  const matches = rows.filter(
    (row) =>
      (!params.get('v') || params.get('v') === row.villageCode) &&
      (!params.get('n') || +params.get('n') === row.neighborhood) &&
      (!query ||
        normalize(data.villages[row.villageCode].name + row.address).includes(
          query,
        )) &&
      (!school ||
        membership(addressResult(data, row, school.level), school.code)) &&
      (!+params.get('audit') || row.registration.flags & +params.get('audit')),
  );
  root.append(
    element(
      'p',
      `${number(matches.reduce((sum, row) => sum + row.records, 0))} 筆門牌 · ${number(new Set(matches.map((row) => row.positionKey)).size)} 個位置`,
    ),
  );
  const map = regionMap(
    data,
    matches,
    params,
    schools,
    (row, level) => addressResult(data, row, level),
    update,
  );
  map.node.append(districtLegend());
  root.append(map.node);
  root.dispose = map.dispose;
  const scope = element('div', '', {
    class: 'scope',
    'aria-label': '目前條件',
  });
  for (const [key, label] of [
    ['v', data.villages[params.get('v')]?.name],
    ['n', params.get('n') + ' 鄰'],
    ['q', params.get('q')],
    ['audit', '核對篩選'],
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
  map.node.append(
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
    map.node.append(element('p', label, { class: 'map-condition' }));
  if (params.get('color') !== 'nei') {
    const level = params.get('color') || 'primary',
      legend = element('div', '', {
        role: 'group',
        'aria-label': `${level === 'junior' ? '國中' : '國小'}學區色票`,
      });
    for (const s of schools.filter(
      (s) => s.level === level && data.schoolCodes.includes(s.code),
    )) {
      const choice = button(s.shortName, () => update({ school: s.code }));
      choice.setAttribute('aria-label', s.shortName);
      choice.setAttribute('aria-pressed', String(s.code === school?.code));
      choice.style.borderLeft = `8px solid ${schoolColor(s.code)}`;
      legend.append(choice);
    }
    map.node.append(legend);
  }
  const schoolList = element('section', '', {
    role: 'region',
    'aria-label': '區域學校',
  });
  schoolList.className = 'hierarchical-list' + ((params.get('lens') || 'school') === 'school' ? ' active-navigation-list' : '');
  const localSchools = regionalSchools(data, summaries);
  const schoolGroups = levels.map(([level, label]) => {
    const group = element('section', '', { class: 'navigation-school-group' });
    group.append(element('h3', label));
    for (const s of localSchools.filter(s => s.level === level)) {
      const choice = button(s.shortName, () => update({ school: s.code, color: s.level }));
      choice.className = 'school-choice';
      choice.setAttribute('aria-label', s.shortName);
      choice.setAttribute('aria-pressed', String(s.code === school?.code));
      if (s.code === school?.code) choice.prepend(navigationIcon('check'));
      choice.append(element('span', `${s.neighborhoods} 里鄰`, { class: 'navigation-meta' }));
      group.append(choice);
    }
    return group;
  });
  const schoolFilter = filterList('篩選學校', schoolGroups);
  schoolFilter.querySelector('input').oninput = event => {
    const query = normalize(event.target.value);
    for (const group of schoolGroups) {
      for (const choice of group.querySelectorAll('.school-choice')) choice.hidden = !normalize(choice.textContent).includes(query);
      group.hidden = ![...group.querySelectorAll('.school-choice')].some(choice => !choice.hidden);
    }
    schoolFilter.querySelector('[role=status]').hidden = schoolGroups.some(group => !group.hidden);
  };
  schoolList.append(schoolFilter);
  const optionalList = element('details');
  optionalList.append(element('summary', '全縣可自由轉入的學校'));
  const optionalSchools = optionalEntries(summaries);
  for (const s of optionalSchools.values())
    optionalList.append(
      button(s.label, () => update({ school: s.schoolCode, color: s.level })),
      element('p', s.sourceText),
    );
  schoolList.append(optionalList);
  root.append(schoolList);
  if (school) {
    scope.append(
      button(`移除條件：${school.shortName}學區`, () =>
        update({ school: null }),
      ),
    );
    root.append(buildSchoolCard({ data, summaries, school, district, optionalSchools, params, update, fit: map.fit }));
  }
  const ledgerRows = school
    ? (district?.rows || []).filter(
        (row) => !params.get('v') || row.villageCode === params.get('v'),
      )
    : Object.values(data.villages)
        .flatMap((v) =>
          v.neighborhoods.map((n) => ({
            regionCode: data.region.code,
            villageCode: v.code,
            villageName: v.name,
            neighborhood: n.number,
            records: { total: n.records },
            positions: n.positions,
            painted: n.painted,
          })),
        )
        .filter(
          (row) =>
            (!params.get('v') || row.villageCode === params.get('v')) &&
            (!params.get('n') || row.neighborhood === +params.get('n')),
        );
  const ledgerLevel = params.get('ledger') || 'primary';
  const ledger = element('table', '', { 'aria-label': '學區里鄰一覽表' });
  const head = element('tr');
  for (const label of [
    '區域',
    '村里',
    '鄰',
    '學區',
    '整鄰門牌',
    '屬於',
    '待核對',
    '位置',
    '推估色塊',
    '地圖',
  ])
    head.append(element('th', label));
  ledger.append(head);
  for (const row of ledgerRows) {
    const focus = parseFocus(params.get('focus'));
    const tr = element('tr', '', {
      'aria-selected': String(
        row.regionCode === data.region.code &&
          row.villageCode === focus?.villageCode &&
          focus.neighborhoods.includes(String(row.neighborhood)),
      ),
    });
    const result = ledgerResult(data, schoolIndex, row, ledgerLevel);
    for (const value of [
      row.regionCode,
      row.villageName,
      row.neighborhood,
      result?.label || '公告未載明',
      row.records.total,
      row.records.belonging ?? '—',
      row.records.pending ?? '—',
      row.positions,
      row.painted ? '有' : '無',
    ])
      tr.append(element('td', String(value)));
    const sourceDetails = element('details');
    sourceDetails.append(element('summary', '公告原文與條件'));
    if (result) sourceDetails.append(resultView(result));
    for (const note of summaries
      .flatMap((summary) => summary.schoolNotes || [])
      .filter(
        (note) =>
          note.level === ledgerLevel &&
          result?.schools.includes(note.schoolCode),
      ))
      sourceDetails.append(
        element('p', `${note.tags.join('、')} · ${note.sourceText}`),
      );
    tr.children[3].append(sourceDetails);
    const action = element('td');
    action.append(coverageLink(data, row, school, update));
    tr.append(action);
    ledger.append(tr);
  }
  labelTableColumns(ledger);
  for (const item of district?.unmappedLocalities || [])
    root.append(element('p', `對不到村里的公告範圍：${item.sourceText}`));
  root.append(
    ledger,
    button('下載 CSV', () =>
      downloadCSV(
        data,
        summaries,
        ledgerRows,
        schoolIndex,
        csvFilename(data, summaries, school, params),
      ),
    ),
  );
  const list = element('div', '', { 'aria-label': '門牌清單' });
  for (const row of matches.slice(0, 100)) {
    const candidate = button(
      `${data.villages[row.villageCode].name} ${row.address}`,
      () => update({ site: row.site, addr: row.address, focus: null }),
    );
    candidate.setAttribute('aria-label', candidate.textContent);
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
  root.append(list);
  const selected = matches.find(
    (row) =>
      row.site === params.get('site') &&
      (!params.get('addr') || row.address === params.get('addr')),
  );
  const needsCandidate = selected && !params.get('addr') && matches.some(row => row.positionKey === selected.positionKey && row.key !== selected.key);
  if (selected) {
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
      if (
        data.districts[`${selected.villageCode}/${selected.neighborhood}`][
          level
        ].kind === 'byAddress'
      )
        card.append(
          element('p', `${label}依門牌判定`, {
            class: 'district-badge district-byAddress',
          }),
        );
      const row = element('div', '', { class: 'answer-district-row' });
      const actions = schoolActions(result, level, schools, update);
      actions.className = 'answer-desktop-actions';
      row.append(element('h4', label), resultView(result, code => button(
        schools.find(s => s.code === code && s.level === level)?.shortName || code,
        () => update({ school: code, color: level, site: null, addr: null, focus: null }),
      )), actions);
      card.append(row);
    }
    const flags = auditFlags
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
    const choices = element('details');
    choices.append(
      element('summary', `另有 ${optional.size} 所學校可自由轉入`),
    );
    for (const s of optional.values())
      choices.append(element('p', `${s.label} · ${s.sourceText}`));
    card.append(choices);
    card.append(element('p', '官方里界：實線 · 鄰別：門牌登記 · 色塊：推估鄰界，非官方界線'));
    card.append(element('p', '實際入學與總量管制以教育處與學校公告為準'));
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
    card.append(
      doorplate(
        `推估鄰別：${data.villages[code].name} ${neighborhoods.join('、')} 鄰`,
        '推估鄰界，非官方界線',
        '推估鄰別',
      ),
    );
    for (const n of neighborhoods)
      for (const [level, label] of levels) {
        const result = data.districts[`${code}/${n}`][level];
        card.append(
          element('h4', `${n} 鄰 ${label}`),
          resultView(result),
          schoolActions(result, level, schools, update),
        );
      }
    root.append(card);
  }
  const audit = auditView(data, rows, update);
  const workspace = element('div', '', { class: 'region-workspace' });
  const sidebar = element('aside', '', { class: 'region-sidebar' });
  sidebar.append(backLink(data.region.countyName, '#/?county=' + data.region.countyCode));
  const mapArea = element('div', '', {
    class: 'region-map-area',
    role: 'tabpanel',
    id: 'region-panel',
    'aria-labelledby': 'region-lens-' + (params.get('lens') || 'school'),
  });
  const { tabs, village: villageControl, neighborhood: neighborhoodControl, color: colorControl,
    ledger: ledgerControl, audit: auditControl, layers: layersControl } = controls;
  {
    const queryControls = element('div', '', {
      class: 'region-query-controls',
    });
    queryControls.append(
      tabs,
      ...forms,
      villageControl,
      neighborhoodControl,
      auditControl,
    );
    const toggleQuery = button('條件', () => {
      const expanded = queryControls.classList.toggle('query-expanded');
      toggleQuery.setAttribute('aria-expanded', String(expanded));
    });
    toggleQuery.className = 'mobile-query-toggle';
    toggleQuery.setAttribute('aria-label', '查詢條件');
    toggleQuery.setAttribute('aria-expanded', 'false');
    queryControls.append(toggleQuery);
    sidebar.append(queryControls);
    const mapOptions = element('div', '', { class: 'map-options' });
    mapOptions.append(colorControl, layersControl);
    map.node.querySelector('.map-stage').append(mapOptions);
  }
  const schoolCard = root.querySelector('[aria-label="學校卡"]');
  const answer = root.querySelector('[aria-label="門牌答案"]');
  const selection = root.querySelector('[aria-label="選取資訊"]');
  const lens = params.get('lens') || 'school';
  if (lens === 'audit') sidebar.append(audit);
  if (lens === 'area') {
    const villageList = element('section', '', { 'aria-label': '區域村里', class: 'hierarchical-list active-navigation-list' });
    const rows = Object.values(data.villages).map(v => {
      const row = element('div', '', { class: 'navigation-row' });
      const choice = button(v.name, () => update({ v: v.code, n: null }));
      choice.setAttribute('aria-label', v.name);
      choice.setAttribute('aria-pressed', String(params.get('v') === v.code));
      if (params.get('v') === v.code) choice.prepend(navigationIcon('check'));
      row.append(choice, element('span', `${v.neighborhoods.length} 鄰`, { class: 'navigation-meta' }));
      return row;
    });
    villageList.append(filterList('篩選村里', rows));
    const selectedVillage = data.villages[params.get('v')];
    if (selectedVillage) {
      const neighbors = element('div', '', { role: 'group', 'aria-label': selectedVillage.name + '鄰別', class: 'neighborhood-choices' });
      neighbors.append(element('h3', selectedVillage.name + '鄰別'));
      for (const n of selectedVillage.neighborhoods) {
        const choice = button(n.number + ' 鄰', () => update({ n: String(n.number) }));
        choice.setAttribute('aria-label', n.number + ' 鄰');
        choice.setAttribute('aria-pressed', String(params.get('n') === String(n.number)));
        if (params.get('n') === String(n.number)) choice.prepend(navigationIcon('check'));
        neighbors.append(choice);
      }
      villageList.append(neighbors);
    }
    sidebar.append(villageList);
  }
  if (lens === 'school') sidebar.append(schoolList);
  if (schoolCard) sidebar.append(schoolCard);
  sidebar.append(list);
  if (lens !== 'school') sidebar.append(schoolList);
  if (lens !== 'audit') {
    const details = element('details');
    details.append(element('summary', '核對清單'), audit);
    sidebar.append(details);
  }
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
      if (primarySchool) update({ school: primarySchool.code, color: 'primary', site: null, addr: null, focus: null });
      else {
        schoolChoices.hidden = false;
        showDistrict.setAttribute('aria-expanded', 'true');
        schoolChoices.querySelector('button')?.focus();
        schoolChoices.scrollIntoView({ block: 'nearest' });
      }
    });
    showDistrict.className = 'primary-action';
    if (!primarySchool) showDistrict.setAttribute('aria-expanded', 'false');
    const showLedger = button('學區里鄰一覽表', () => {
      answer.classList.add('answer-collapsed');
      summary.hidden = false;
      ledger.tabIndex = -1;
      ledger.focus({ preventScroll: true });
      ledger.scrollIntoView({ block: 'start' });
    });
    actions.append(showDistrict, showLedger);
    if (!needsCandidate) answer.append(actions, schoolChoices);
    answer.classList.add('address-answer');
    mapArea.append(answer, summary);
  }
  if (selection) mapArea.append(selection);
  workspace.append(sidebar, mapArea);
  root.insertBefore(workspace, ledger);
  root.insertBefore(element('h3', '學區里鄰一覽表'), ledger);
  root.insertBefore(ledgerControl, ledger);
  root.insertBefore(
    element(
      'p',
      `${ledgerRows.length} 鄰 · ${ledgerLevel === 'junior' ? '國中' : '國小'}學區`,
    ),
    ledger,
  );
  const mobileVersions = versions(data, summaries, false);
  mobileVersions.classList.add('mobile-region-versions');
  root.append(mobileVersions);
  return root;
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
    () => update({ school: code, color: level, site: null, addr: null, focus: null }),
  ));
}

function schoolActions(result, level, schools, update) {
  const node = element('div');
  for (const code of result.schools) {
    const school = schools.find((s) => s.code === code && s.level === level);
    node.append(
      button(`查看${school?.shortName || code}學區`, () =>
        update({
          school: code,
          color: level,
          site: null,
          addr: null,
          focus: null,
        }),
      ),
    );
  }
  return node;
}

function auditView(data, rows, update) {
  const node = element('section', '', {
    role: 'region',
    'aria-label': '核對清單',
  });
  node.append(element('h3', '核對清單'));
  for (const [flag, label] of auditFlags) {
    const count = new Set(
      rows
        .filter((row) => row.registration.flags & flag)
        .map((row) => row.positionKey),
    ).size;
    node.append(
      button(`${label}：${number(count)} 個位置`, () =>
        update({ audit: String(flag) }),
      ),
    );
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
  for (const village of Object.values(data.villages))
    for (const n of village.neighborhoods) {
      const pair = data.districts[`${village.code}/${n.number}`];
      const pending = levels.filter(
        ([level]) =>
          pair[level].kind === 'pending' ||
          pair[level].branches?.some((b) => b.result.kind === 'pending'),
      );
      if (!n.painted || pending.length) {
        const entry = element(
          'p',
          `${!n.painted ? '無推估色塊 · ' : ''}${pending.map(([level, label]) => label + ' ' + pair[level].label).join(' · ')}`,
        );
        entry.prepend(
          button(`查看${village.name}第 ${n.number} 鄰`, () =>
            update({ v: village.code, n: String(n.number), lens: 'audit' }),
          ),
        );
        node.append(entry);
      }
    }
  node.append(element('h4', '對不到村里的公告範圍'));
  for (const item of data.unmappedLocalities || [])
    node.append(
      element('p', `${item.sourceText}（第 ${item.page} 頁 ${item.rowId}）`),
    );
  if (!data.unmappedLocalities?.length) node.append(element('p', '無'));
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
