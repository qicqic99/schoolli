import { colors as themeColors } from './colors.js';
import { element } from './controls.js';

export const districtKinds = {
  single: '一般',
  free: '自由學區',
  byAddress: '依門牌判定',
  byStudent: '依學生條件分校',
  pending: '待核對',
};
const schoolPalette = [
  '#527eaf',
  '#438b81',
  '#9372b3',
  '#bd687a',
  '#6b879e',
  '#74864c',
  '#966a53',
  '#5e70a5',
  '#9e5794',
  '#4f8794',
  '#99777e',
];
export function schoolColor(key) {
  let hash = 0;
  for (const letter of String(key))
    hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return schoolPalette[hash % schoolPalette.length];
}
/** A school retains its color in every region; amber replaces only the selected school. */
export function districtColors(result, selectedSchool) {
  const codes =
    result.kind === 'byStudent'
      ? result.branches.flatMap((branch) => branch.result.schools)
      : result.schools;
  const colors = codes.map((code) =>
    code === selectedSchool ? themeColors['selected'] : schoolColor(code),
  );
  if (result.kind === 'pending') colors.push(themeColors['pending']);
  if (!colors.length) colors.push(themeColors['pending']);
  if (result.kind === 'pending' && colors.length === 1) colors.push(themeColors['panel']);
  return colors;
}
export function districtSwatch(kind, colors) {
  const node = element('span', '', {
    class: 'district-swatch',
    'aria-hidden': 'true',
  });
  node.style.backgroundColor = colors[0];
  if (kind === 'byAddress') {
    node.style.backgroundColor = themeColors['panel'];
    node.style.backgroundImage = `radial-gradient(circle at 5px 9px, ${colors[0]} 3px, transparent 4px), radial-gradient(circle at 14px 9px, ${colors[1]} 3px, transparent 4px), radial-gradient(circle at 23px 9px, ${colors[2]} 3px, transparent 4px)`;
  } else if (kind !== 'single') {
    const stops = colors
      .map((color, i) => `${color} ${i * 6}px ${(i + 1) * 6}px`)
      .join(',');
    node.style.backgroundImage = `repeating-linear-gradient(${kind === 'byStudent' ? 'to bottom' : '135deg'}, ${stops})`;
  }
  return node;
}
export function districtLegend() {
  const legend = element('div', '', {
    role: 'group',
    'aria-label': '學區狀態圖例',
    class: 'district-legend',
  });
  for (const [kind, label] of Object.entries(districtKinds)) {
    const item = element('span');
    const colors =
      kind === 'single'
        ? [schoolPalette[0]]
        : kind === 'pending'
          ? [schoolPalette[0], themeColors['pending']]
          : schoolPalette.slice(0, 3);
    item.append(
      districtSwatch(kind, colors),
      element(
        'span',
        kind === 'byAddress' ? label + '（依各門牌結果）' : label,
      ),
    );
    legend.append(item);
  }
  return legend;
}
