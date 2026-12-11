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
function normalize(value) {
  return value
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replace(/-/g, '之')
    .replaceAll('台', '臺')
    .replaceAll('路ㄧ段', '路一段');
}
function button(text, action) {
  const node = element('button', text, {
    type: 'button',
    'data-region-focus': text,
  });
  node.onclick = action;
  return node;
}
function addressRows(data) {
  if (rowCache.has(data)) return rowCache.get(data);
  const rows = [];
  for (const [positionKey, position] of Object.entries(data.positions)) {
    for (const [site, registration] of Object.entries(position.registrations)) {
      const [, villageCode, neighborhood] = site.split('~');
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
  }
  rowCache.set(data, rows);
  return rows;
}
function addressResult(data, row, level) {
  const result =
    data.districts[`${row.villageCode}/${row.neighborhood}`][level];
  if (result.kind !== 'byAddress') return result;
  return result.branches.find(
    (branch) => branch.id === data.addressDistricts?.[row.key]?.[level],
  )?.result;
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
export function regionView(
  data,
  summaries,
  params,
  update,
  selectedSchool,
  schoolIndex,
  controls = [],
  forms = [],
) {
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
          [
            'lens',
            'q',
            'school',
            'v',
            'n',
            'site',
            'addr',
            'audit',
            'focus',
            'color',
            'layers',
            'ledger',
            'gen',
          ].map((key) => [key, null]),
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
  for (const s of schools.filter((s) => data.schoolCodes.includes(s.code))) {
    const choice = button(s.shortName, () =>
      update({ school: s.code, color: s.level }),
    );
    choice.className = 'school-choice';
    choice.setAttribute('aria-label', s.shortName);
    choice.setAttribute('aria-pressed', String(s.code === school?.code));
    schoolList.append(choice);
  }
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
    const card = element('section', '', {
      role: 'region',
      'aria-label': '學校卡',
    });
    card.append(element('h3', school.shortName));
    if (school.site?.address && school.site.villageName)
      card.append(
        doorplate(
          `${school.site.villageName}第 ${school.site.neighborhood} 鄰`,
          school.site.address,
        ),
      );
    card.append(element('p', school.address));
    if (school.siteStatus?.status === 'unmatched')
      card.append(
        element('p', `校址未對應：${school.siteStatus.reason || ''}`),
      );
    else if (!school.site)
      card.append(element('p', `校址位於${school.regionName}（尚未收錄）`));
    else
      for (const site of school.site.registrations || [school.site])
        card.append(
          element(
            'p',
            `門牌登記：${site.villageName}第 ${site.neighborhood} 鄰`,
          ),
        );
    if (school.branchNames?.length)
      card.append(element('p', `分校：${school.branchNames.join('、')}`));
    const notesSection = element('div');
    const notes = summaries
      .flatMap((summary) => summary.schoolNotes || [])
      .filter(
        (note) =>
          note.schoolCode === school.code && note.level === school.level,
      );
    for (const note of notes)
      notesSection.append(
        element('p', `${note.tags.join('、')} · ${note.sourceText}`),
      );
    for (const s of optionalSchools.values())
      if (s.schoolCode === school.code && s.level === school.level)
        card.append(element('p', `全縣可自由轉入 · ${s.sourceText}`));
    for (const item of district?.unmappedLocalities || [])
      card.append(element('p', `對不到村里的範圍：${item.sourceText}`));
    card.append(versions(data, summaries));
    const completeness = district?.completeness || school.completeness;
    card.append(
      element('p', completeness.label + (completeness.reasons.length ? '：' + completeness.reasons.join('、') : '')),
    );
    const counts = (district?.rows || []).reduce(
      (sum, row) => ({
        belonging: sum.belonging + row.records.belonging,
        pending: sum.pending + row.records.pending,
      }),
      { belonging: 0, pending: 0 },
    );
    card.append(
      element(
        'p',
        `屬於 ${number(counts.belonging)} 筆 · 待核對 ${number(counts.pending)} 筆`,
      ),
    );
    const coverageGroups = new Map();
    for (const row of district?.rows || []) {
      const key = `${row.regionCode}/${row.villageCode}`;
      if (!coverageGroups.has(key)) coverageGroups.set(key, []);
      coverageGroups.get(key).push(row);
    }
    card.append(
      element(
        'p',
        `學區村里數 ${coverageGroups.size} · 學區鄰數 ${district?.rows.length || 0}`,
      ),
    );
    for (const group of coverageGroups.values()) {
      const row = group[0];
      if (row.regionCode !== data.region.code) continue;
      const numbers = group
        .map((item) => item.neighborhood)
        .sort((a, b) => a - b);
      card.append(
        button(`${row.villageName} · ${neighborhoodRanges(numbers)} 鄰`, () =>
          update({
            site: null,
            addr: null,
            focus: `${row.villageCode}:${numbers.join(',')}`,
          }),
        ),
      );
    }
    card.append(notesSection);
    for (const row of district?.rows || []) {
      const coverage = element(
        'p',
        `${row.villageName}第 ${row.neighborhood} 鄰 · ${row.result.label} · 屬於 ${row.records.belonging} · 待核對 ${row.records.pending} `,
      );
      coverage.append(coverageLink(data, row, school, update));
      card.append(coverage);
    }
    card.append(
      button('查看學區地圖範圍', () => {
        if (
          ['v', 'n', 'q', 'audit', 'site', 'addr', 'focus'].some((key) =>
            params.has(key),
          )
        )
          update({
            v: null,
            n: null,
            q: null,
            audit: null,
            site: null,
            addr: null,
            focus: null,
          });
        else map.fit();
      }),
    );
    root.append(card);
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
    const [focusVillage, focusNumbers = ''] = (params.get('focus') || '').split(
      ':',
    );
    const tr = element('tr', '', {
      'aria-selected': String(
        row.regionCode === data.region.code &&
          row.villageCode === focusVillage &&
          focusNumbers.split(',').includes(String(row.neighborhood)),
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
    const flags = [
      [1, '登記里界外'],
      [2, '同座標登記不同里鄰'],
      [4, '最近門牌的鄰別不同'],
      [8, '最近點異鄰等距'],
    ]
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
    const [code, list] = params.get('focus').split(':');
    const card = element('section', '', {
      role: 'region',
      'aria-label': '選取資訊',
    });
    card.append(
      doorplate(
        `推估鄰別：${data.villages[code].name} ${list.split(',').join('、')} 鄰`,
        '推估鄰界，非官方界線',
        '推估鄰別',
      ),
    );
    for (const n of list.split(','))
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
  const mapArea = element('div', '', {
    class: 'region-map-area',
    role: 'tabpanel',
    id: 'region-panel',
    'aria-labelledby': 'region-lens-' + (params.get('lens') || 'school'),
  });
  const [
    tabs,
    villageControl,
    neighborhoodControl,
    colorControl,
    ledgerControl,
    auditControl,
    layersControl,
  ] = controls;
  if (tabs) {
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
  if (schoolCard) sidebar.append(schoolCard);
  if (lens === 'address' || lens === 'area') sidebar.append(list, schoolList);
  else sidebar.append(schoolList, list);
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
  if (ledgerControl) root.insertBefore(ledgerControl, ledger);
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

function membership(result, code) {
  if (!result?.schools.includes(code)) return null;
  if (result.kind === 'pending') return 'pending';
  if (result.kind === 'byStudent')
    return result.branches.some(
      (b) => membership(b.result, code) === 'belonging',
    )
      ? 'belonging'
      : 'pending';
  return 'belonging';
}

function versions(data, summaries, showExpiration = true) {
  const node = element('div', '', { class: 'versions' });
  const year = academicYearAt(new Date());
  for (const { announcement: a } of summaries) {
    node.append(
      element(
        'p',
        `${a.academicYear} 學年度 · 學區公告 ${a.date} · 門牌資料 ${data.sources.addresses.date}`,
      ),
    );
    if (showExpiration && a.academicYear < year)
      node.append(element('p', '公告學年度已過期，請向主管機關確認最新公告'));
  }
  return node;
}

function coverageLink(data, row, school, update) {
  if (row.regionCode !== data.region.code)
    return element('a', '到該區地圖', {
      href: `#/r/${row.regionCode}?school=${school.code}`,
      title: `${row.villageName}第 ${row.neighborhood} 鄰`,
    });
  return button(`${row.villageName}第 ${row.neighborhood} 鄰`, () =>
    update({
      site: null,
      addr: null,
      focus: `${row.villageCode}:${row.neighborhood}`,
    }),
  );
}
function ledgerResult(data, index, row, level) {
  if (row.regionCode === data.region.code)
    return data.districts[`${row.villageCode}/${row.neighborhood}`]?.[level];
  return index?.schools
    .filter((s) => s.level === level)
    .flatMap((s) => s.rows)
    .find(
      (r) =>
        r.regionCode === row.regionCode &&
        r.villageCode === row.villageCode &&
        r.neighborhood === row.neighborhood,
    )?.result;
}

function conditionLabel(condition) {
  if (!condition) return '';
  if (condition.kind === 'student')
    return condition.gender === 'male' ? '男生' : '女生';
  if (condition.text) return condition.text;
  if (condition.kind === 'otherwise') return '其餘';
  if (condition.kind === 'range')
    return `${condition.street} ${condition.from} 至 ${condition.to} 號${condition.parity ? `（${condition.parity === 'odd' ? '單號' : '雙號'}）` : ''}`;
  if (condition.kind === 'parity')
    return `${condition.street || ''}${condition.field === 'lane' ? '巷' : '號'}${condition.parity === 'odd' ? '單號' : '雙號'}`;
  if (condition.kind === 'addresses') return condition.addresses.join('、');
  return condition.kind;
}
function conditions(result) {
  return (
    (result?.branches || [])
      .map(
        (branch) =>
          `${conditionLabel(branch.condition)}：${branch.result.label || '公告未載明'}${branch.result.branches ? '（' + conditions(branch.result) + '）' : ''}`,
      )
      .join('；') ||
    result?.conditionLabel ||
    ''
  );
}
function sources(result) {
  const all = [
    ...(result?.sources || []),
    ...(result?.branches || []).flatMap((b) => sources(b.result)),
  ];
  return [
    ...new Map(all.map((source) => [JSON.stringify(source), source])).values(),
  ].sort(
    (a, b) =>
      a.page - b.page ||
      a.rowId.localeCompare(b.rowId, 'zh-TW', { numeric: true }) ||
      (a.statementId || '').localeCompare(b.statementId || ''),
  );
}
function downloadCSV(data, summaries, rows, index, filename) {
  const header = [
    '區域代碼',
    '公告版本',
    '里',
    '鄰',
    '國小學區',
    '國小學區類型',
    '國小條件',
    '國小公告原文',
    '國小來源參照',
    '國中學區',
    '國中學區類型',
    '國中條件',
    '國中公告原文',
    '國中來源參照',
    '整鄰門牌筆數',
    '屬於',
    '待核對',
    '門牌位置數',
    '推估色塊',
  ];
  const lines = [header];
  for (const row of rows) {
    const cells = [
      row.regionCode,
      summaries
        .map(
          ({ announcement: a }) => `${a.id} ${a.academicYear}學年度 ${a.date}`,
        )
        .join('｜'),
      row.villageName,
      row.neighborhood,
    ];
    for (const [level] of levels) {
      const result = ledgerResult(data, index, row, level),
        refs = sources(result);
      cells.push(
        result?.label || '公告未載明',
        result?.announcementGap ? '公告未載明' : kinds[result?.kind] || '公告未載明',
        conditions(result),
        refs.map((s) => s.sourceText).join('｜'),
        refs
          .map((s) => `${s.announcementId} 第${s.page}頁 ${s.rowId}`)
          .join('｜'),
      );
    }
    cells.push(
      row.records.total,
      row.records.belonging ?? '',
      row.records.pending ?? '',
      row.positions,
      row.painted ? '有' : '無',
    );
    lines.push(cells);
  }
  const escape = (value) =>
    /[",\r\n]/.test(String(value))
      ? '"' + String(value).replaceAll('"', '""') + '"'
      : String(value);
  const blob = new Blob(
    [
      '\ufeff' +
        lines.map((line) => line.map(escape).join(',')).join('\r\n') +
        '\r\n',
    ],
    { type: 'text/csv;charset=utf-8' },
  );
  const url = URL.createObjectURL(blob),
    link = element('a', '', {
      href: url,
      download: filename,
    });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  for (const [flag, label] of [
    [1, '登記里界外'],
    [2, '同座標登記不同里鄰'],
    [4, '最近門牌的鄰別不同'],
    [8, '最近點異鄰等距'],
  ]) {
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

function csvFilename(data, summaries, school, params) {
  const year = summaries[0]?.announcement.academicYear || '';
  const scope =
    school?.shortName || (data.region.name.endsWith('市') ? '全市' : '全區');
  const village = params.get('v')
    ? '_' + data.villages[params.get('v')].name
    : '';
  return `${data.region.name}${year}學年度學區里鄰_${scope}${village}.csv`;
}

function neighborhoodRanges(numbers) {
  const result = [];
  for (let i = 0; i < numbers.length; i++) {
    let end = i;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1)
      end++;
    result.push(end > i ? `${numbers[i]}–${numbers[end]}` : String(numbers[i]));
    i = end;
  }
  return result.join('、');
}

export function academicYearAt(date) {
  return date.getFullYear() - 1911 - (date.getMonth() < 7 ? 1 : 0);
}
