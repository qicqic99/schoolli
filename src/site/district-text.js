export function ledgerResult(data, index, row, level) {
  const local = data.districts[`${row.villageCode}/${row.neighborhood}`]?.[level];
  if (local) return local;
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
  if (condition.kind === 'range') {
    const unit = condition.field === 'lane' ? '巷' : '號';
    const range = condition.field === 'lane' && condition.from === condition.to
      ? `${condition.from}${unit}`
      : `${condition.from} 至 ${condition.to} ${unit}`;
    const parity = condition.parity ? `（${condition.parity === 'odd' ? '單' : '雙'}${unit}）` : '';
    return `${condition.street}${condition.lane || ''} ${range}${parity}`;
  }
  if (condition.kind === 'parity')
    return `${condition.street || ''}${condition.parity === 'odd' ? '單號' : '雙號'}${condition.field === 'lane' ? '巷' : ''}`;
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
