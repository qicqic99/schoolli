export const regionKeys = ['lens', 'q', 'school', 'scope', 'campus', 'v', 'n', 'site', 'addr', 'audit', 'focus', 'color', 'layers', 'ledger', 'gen'];
export const auditFlags = [
  [1, '登記里界外'],
  [2, '同座標登記不同里鄰'],
  [4, '最近門牌的鄰別不同'],
  [8, '最近點異鄰等距'],
];
export const coverageLabels = { collected: '已收錄', partial: '部分收錄', uncollected: '尚未收錄' };
export function auditOptions(data) {
  return data.neighborhoodSource === 'official' ? [...auditFlags,
    [16, '落點與登記鄰不同'], [32, '落在官方鄰界圖外'], [64, '登記鄰無官方圖'],
    [128, '官方有圖無門牌'], [256, '官方鄰界重疊'],
  ] : auditFlags;
}
