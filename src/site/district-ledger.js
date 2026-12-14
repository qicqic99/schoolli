import { element, regionButton as button } from './controls.js';
import { coverageLink } from './school-card.js';
import { ledgerResult } from './district-text.js';
import { parseFocus } from './region-keys.js';
import { csvFilename, downloadCSV } from './region-csv.js';
import { normalize } from './search-text.js';

export function createDistrictLedger({ data, regions, school, summaries, district, schoolIndex, schoolScope, params, update, resultView, levelControl }) {
  const ledgerRows = school
    ? (district?.rows || []).filter(
        (row) => (!params.get('v') || row.villageCode === params.get('v')) &&
          (!schoolScope || !params.has('n') || row.neighborhood === +params.get('n')),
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
  const ledgerLevel = params.get('ledger') || school?.level || 'primary';
  levelControl.querySelector('select').value = ledgerLevel;
  const scope = JSON.stringify([data.region.code, params.get('scope'), params.get('lens'), school?.code, params.get('v'), params.get('n')]);
  const saved = history.state?.districtLedger;
  const state = saved?.scope === scope ? saved : { scope, open: false, query: '', returnKey: '' };
  function save() {
    history.replaceState({ ...history.state, districtLedger: state }, '');
  }
  const node = element('section', '', { class: 'district-ledger', 'aria-label': '里鄰明細' });
  const toggle = button('', () => state.open ? close() : showLedger(toggle));
  toggle.className = 'ledger-toggle';
  toggle.setAttribute('aria-controls', 'district-ledger-panel');
  toggle.append(element('strong', '學區里鄰一覽表'), element('span', `共 ${ledgerRows.length} 鄰`));
  const panel = element('div', '', { class: 'ledger-panel', id: 'district-ledger-panel' });
  node.append(toggle, panel);
  const search = element('input', '', { type: 'search', 'aria-label': '搜尋里鄰明細', placeholder: '村里、鄰號、校名或學校代碼' });
  search.value = state.query;
  const clear = button('清除搜尋', () => {
    search.value = '';
    search.oninput();
    search.focus();
  });
  const status = element('p', '', { role: 'status', class: 'ledger-status' });
  const viewport = element('div', '', { class: 'ledger-scroll', tabindex: '0', 'aria-label': '可捲動的里鄰明細', role: 'region' });
  const table = element('table', '', { 'aria-label': '學區里鄰一覽表', tabindex: '-1' });
  const head = table.createTHead().insertRow();
  const columns = ['區域', '村里', '鄰', '學區', '整鄰門牌', '屬於', '待核對', data.neighborhoodSource === 'official' ? '門牌位置' : '位置', data.neighborhoodSource === 'official' ? '官方鄰界' : '推估色塊', '地圖'];
  for (const label of columns)
    head.append(element('th', label, { scope: 'col' }));
  const body = table.createTBody();
  const filename = csvFilename(data, summaries, school, params, schoolScope);
  const downloadLedger = () => downloadCSV(data, summaries, ledgerRows, schoolIndex, filename);
  let matches = [];
  const filteredDownload = button('下載搜尋結果 CSV', () => downloadCSV(data, summaries, matches, schoolIndex, filename.replace(/\.csv$/, '_搜尋結果.csv')));
  const tools = element('div', '', { class: 'ledger-tools' });
  const downloads = element('div', '', { class: 'ledger-downloads' });
  tools.append(search, clear, levelControl);
  downloads.append(button('下載全部里鄰 CSV', downloadLedger), filteredDownload);
  panel.append(tools, status, downloads, viewport);
  for (const item of district?.unmappedLocalities || [])
    panel.append(element('p', `對不到村里的公告範圍：${item.sourceText}`));

  const focus = parseFocus(params.get('focus'));
  const names = new Map(summaries.flatMap(summary => summary.schools || [])
    .filter(item => item.level === ledgerLevel)
    .map(item => [item.code, [item.shortName, item.name].filter(Boolean).join(' ')]));
  const regionNames = new Map(regions.map(region => [region.code, region.name]));
  const notes = summaries.flatMap(summary => summary.schoolNotes || [])
    .filter(note => note.level === ledgerLevel);
  function createRow({ row, result }) {
    const tr = element('tr', '', {
      'aria-selected': String(
        row.villageCode === focus?.villageCode &&
          focus.neighborhoods.includes(String(row.neighborhood)),
      ),
    });
    for (const value of [
      regionNames.get(row.regionCode) || row.regionCode,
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
    tr.cells[0].title = row.regionCode;
    tr.cells[3].dataset.level = ledgerLevel === 'junior' ? '國中學區' : '國小學區';
    const sourceDetails = element('details');
    sourceDetails.append(element('summary', '公告原文與條件'));
    sourceDetails.ontoggle = () => {
      if (!sourceDetails.open) return;
      sourceDetails.ontoggle = null;
      if (result) sourceDetails.append(resultView(result));
      for (const note of notes) {
        if (result?.schools.includes(note.schoolCode))
          sourceDetails.append(element('p', `${note.tags.join('、')} · ${note.sourceText}`));
      }
    };
    tr.children[3].append(sourceDetails);
    const action = element('td');
    const rowLink = coverageLink(data, row, school, patch => {
      state.returnRow = patch.focus;
      state.returnHash = location.hash;
      save();
      update(patch, { fromLedger: true });
    });
    if (data.villages[row.villageCode]) {
      rowLink.dataset.ledgerRow = `${row.villageCode}:${row.neighborhood}`;
      rowLink.title = rowLink.textContent;
      rowLink.replaceChildren(
        element('span', '地圖定位', { class: 'ledger-map-label' }),
        element('span', rowLink.title, { class: 'ledger-map-locality' }),
      );
      rowLink.setAttribute('aria-description', '在地圖上定位這一鄰');
    }
    action.append(rowLink);
    tr.append(action);
    Array.from(tr.cells).forEach((cell, index) => { cell.dataset.column = columns[index]; });
    return tr;
  }

  let entries;
  function renderRows() {
    entries ??= ledgerRows.map(row => {
      const result = ledgerResult(data, schoolIndex, row, ledgerLevel);
      const schools = (result?.schools || []).map(code => `${code} ${names.get(code) || ''}`);
      const text = normalize([regionNames.get(row.regionCode), row.villageName, result?.label, ...schools].join(' '));
      return { row, result, text };
    });
    const terms = search.value.normalize('NFKC').trim().replace(/(?:第\s*)?(\d+)\s*鄰/g, '$1鄰').split(/\s+/).filter(Boolean);
    const filtered = entries.filter(({ row, text }) => terms.every(term => {
      const part = /^(.*?)(?:第)?(\d+)(鄰)?$/.exec(term);
      if (part && (part[3] || part[1] || part[2].length <= 3))
        return row.neighborhood === Number(part[2]) && normalize(row.villageName).includes(normalize(part[1]));
      return text.includes(normalize(term));
    }));
    viewport.style.minHeight = search.value && state.scrollHeight
      ? `min(${state.scrollHeight}px, 65dvh, 44rem)` : '';
    matches = filtered.map(entry => entry.row);
    clear.disabled = !search.value;
    filteredDownload.hidden = !terms.length;
    filteredDownload.disabled = !matches.length;
    status.textContent = matches.length ? `顯示 ${matches.length} / ${ledgerRows.length} 鄰` : '查無符合條件的里鄰（0 鄰）';
    if (!table.parentNode) viewport.append(table);
    body.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const entry of filtered) {
      entry.node ??= createRow(entry);
      fragment.append(entry.node);
    }
    body.append(fragment);
    viewport.scrollTop = 0;
  }
  search.oncompositionend = () => search.oninput();
  search.oninput = event => {
    if (event?.isComposing || state.query === search.value) return;
    if (!state.query && search.value) state.scrollHeight = viewport.clientHeight;
    state.query = search.value;
    save();
    renderRows();
  };
  function reflect() {
    panel.hidden = !state.open;
    toggle.setAttribute('aria-expanded', String(state.open));
    if (state.open) renderRows();
  }
  function close() {
    state.open = false;
    delete state.returnRow;
    save();
    reflect();
    const origin = state.returnKey && document.querySelector(`[data-region-focus="${CSS.escape(state.returnKey)}"]`);
    (origin?.getClientRects().length ? origin : toggle).focus();
  }
  function showLedger(trigger) {
    const origin = trigger?.currentTarget || trigger || document.activeElement;
    state.returnKey = origin?.dataset?.regionFocus || '';
    state.open = true;
    save();
    reflect();
    (origin === toggle ? search : table).focus({ preventScroll: true });
    node.scrollIntoView({ block: 'start' });
  }
  toggle.dataset.regionFocus = 'ledger-toggle';
  node.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.open) {
      event.preventDefault();
      close();
    }
  });
  reflect();
  return { node, showLedger, downloadLedger };
}
