import { auditOptions } from './query-state.js';
import { defaultValue } from './route.js';
export function element(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}
function select(label, key, choices, params, update) {
  const control = element('select', '', { 'aria-label': label, 'data-region-focus': key });
  for (const [value, text] of choices) control.add(new Option(text, value));
  control.value = params.get(key) ?? defaultValue(key);
  control.onchange = () => update({ [key]: control.value });
  const wrapper = element('label', label + ' ');
  wrapper.append(control);
  return wrapper;
}
export function overviewControls(params, update) {
  return [
    select('收錄狀態', 'status', [['all', '全部'], ['collected', '已收錄'], ['partial', '部分收錄'], ['uncollected', '尚未收錄']], params, update),
    select('排序', 'sort', [['code', '行政區代碼'], ...[['name', '名稱'], ['status', '收錄狀態'], ['year', '公告學年度'], ['count', '已收錄區數'], ['reasons', '缺口原因']].flatMap(([key, label]) => [[key, label + ' ↑'], ['-' + key, label + ' ↓']])], params, update),
  ];
}
export function regionControls(data, params, update) {
  const tabs = element('nav', '', { role: 'tablist', 'aria-label': '查詢角度' });
  for (const [value, title] of [['school', '找學校'], ['address', '查門牌'], ['area', '看村里'], ['audit', '核對']]) {
    const tab = element('button', title, { type: 'button', role: 'tab', id: 'region-lens-' + value, 'aria-controls': 'region-panel', 'aria-label': title, 'data-region-focus': 'tab-' + value, tabindex: (params.get('lens') || 'school') === value ? '0' : '-1', 'aria-selected': String((params.get('lens') || 'school') === value) });
    tab.onclick = () => update({ lens: value });
    tab.onkeydown = event => {
      const buttons = [...tabs.children];
      const index = buttons.indexOf(tab);
      const next = { ArrowRight: (index + 1) % 4, ArrowLeft: (index + 3) % 4, Home: 0, End: 3 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      buttons[next].focus();
      buttons[next].click();
    };
    tabs.append(tab);
  }
  const village = select('村里', 'v', [['', '全部村里'], ...Object.values(data.villages).map(v => [v.code, v.name])], params, change => update({ ...change, n: null }));
  const neighborhood = select('鄰', 'n', [['', '全部鄰'], ...(data.villages[params.get('v')]?.neighborhoods || []).map(n => [String(n.number), `${n.number} 鄰`])], params, update);
  const color = select('著色', 'color', [['primary', '國小學區'], ['junior', '國中學區'], ['nei', '鄰別']], params, update);
  const ledger = select('一覽表學級', 'ledger', [['primary', '國小'], ['junior', '國中']], params, update);
  const audit = select('核對篩選', 'audit', [['0', '全部'], ...auditOptions(data).map(([flag, label]) => [String(flag), label])], params, update);
  const layers = element('fieldset');
  layers.append(element('legend', '圖層'));
  const active = new Set((params.get('layers') ?? defaultValue('layers')).split(','));
  const choices = [['area', data.neighborhoodSource === 'official' ? '官方鄰界' : '推估色塊'], ['dots', '門牌點'], ['marks', '核對標記'], ['pins', '校址']];
  if (!document.documentElement.hasAttribute('data-offline-map')) choices.push(['use', 'TGOS 底圖']);
  for (const [key, label] of choices) {
    const control = element('input', '', { type: 'checkbox', 'data-region-focus': 'layer-' + key });
    control.checked = active.has(key);
    control.onchange = () => {
      if (control.checked) active.add(key); else active.delete(key);
      update({ layers: choices.map(([id]) => id).filter(id => active.has(id)).join(',') });
    };
    const wrapper = element('label', label);
    wrapper.prepend(control);
    layers.append(wrapper);
  }
  return { tabs, village, neighborhood, color, ledger, audit, layers };
}

// Keep column context when narrow screens wrap a table row into labelled values.
export function labelTableColumns(table) {
  const headings = [...table.querySelectorAll('th')].map(cell => cell.textContent.replace(/[↕↑↓]/g, '').trim());
  for (const row of table.querySelectorAll('tr'))
    [...row.querySelectorAll('td')].forEach((cell, index) => { cell.dataset.column = headings[index]; });
}

export function regionButton(text, action) {
  const node = element('button', text, {
    type: 'button',
    'data-region-focus': text,
  });
  node.onclick = action;
  return node;
}
