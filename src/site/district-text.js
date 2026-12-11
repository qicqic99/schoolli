export function ledgerResult(data, index, row, level) {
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

export function conditionLabel(condition) {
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
export function conditions(result) {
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
export function sources(result) {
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
