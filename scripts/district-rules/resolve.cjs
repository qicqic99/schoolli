const { isAddressCondition, addressMatches } = require('./address.cjs');
const { serialize } = require('../region-builder/package.cjs');
const key = (value) => serialize(value).toString();
const schoolKey = (s) => key([...s.schools].sort());
function rank(s) {
  return s.scope.kind === 'region' ? 1 : s.scope.kind === 'village' ? 2 : 3;
}
function matches(s, regionCode, villageCode, n) {
  const scope = s.scope;
  if (
    scope.regionCode !== regionCode ||
    scope.kind === 'unmapped' ||
    scope.kind === 'county'
  )
    return false;
  if (scope.kind === 'region') return true;
  if (scope.villageCode !== villageCode) return false;
  if (
    scope.neighborhoods &&
    !scope.neighborhoods.some((x) =>
      Array.isArray(x) ? n >= x[0] && n <= x[1] : x === n,
    )
  )
    return false;
  if (
    scope.exclude?.some((x) =>
      Array.isArray(x) ? n >= x[0] && n <= x[1] : x === n,
    )
  )
    return false;
  return true;
}
function mergeStatements(statements, source) {
  const groups = new Map();
  for (const s of statements) {
    const k = schoolKey(s);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const sets = [...groups.values()].filter(
    (group) =>
      ![...groups.values()].some(
        (other) =>
          group[0].schools.length === 1 &&
          other[0].schools.length > 1 &&
          group[0].schools.every((c) => other[0].schools.includes(c)),
      ),
  );
  if (sets.length !== 1)
    throw new Error(
      `Conflicting statements: rows ${statements.map((s) => s.rowId).join(', ')}`,
    );
  const chosen = sets[0],
    s = chosen[0];
  const branchNames = [
    ...new Set(statements.map((x) => x.branchName).filter(Boolean)),
  ].sort();
  const label =
    branchNames.length && !branchNames.every((name) => s.label.includes(name))
      ? s.label + '（含' + branchNames.join('、') + '）'
      : s.label;
  return {
    kind: s.schools.length > 1 ? 'free' : 'single',
    schools: [...s.schools].sort(),
    label,
    ...(branchNames.length ? { branchNames } : {}),
    sources: statements.map(source),
  };
}
function resolve(statements, source, report, unit, row) {
  if (!statements.length)
    return { kind: 'pending', schools: [], label: '公告未載明', sources: [] };
  const top = Math.max(...statements.map(rank));
  const layer = statements.filter((s) => rank(s) === top);
  const failure = (s) => (reason) =>
    report.addressConditionFailures.push({
      unit,
      statementId: s.id,
      rowId: s.rowId,
      addressKey: row?.key,
      reason,
    });
  const unknown = layer.filter(
    (s) =>
      s.condition?.kind === 'unknown' &&
      (!s.necessaryCondition ||
        !row ||
        addressMatches(s.necessaryCondition, row, failure(s))),
  );
  const matched = layer.filter(
    (s) =>
      isAddressCondition(s.condition) &&
      row &&
      addressMatches(s.condition, row, failure(s)),
  );
  const selected = matched.length
    ? matched
    : layer.filter(
        (s) =>
          !isAddressCondition(s.condition) && s.condition?.kind !== 'unknown',
      );
  const remaining = selected.length
    ? mergeStatements(selected, source)
    : resolve(
        statements.filter((s) => rank(s) < top),
        source,
        report,
        unit,
        row,
      );
  let result = remaining;
  if (unknown.length) {
    const groups = new Map();
    for (const s of unknown) {
      const k = key({ condition: s.condition, schools: [...s.schools].sort() });
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const branches = [...groups.values()].map((group) => ({
      id: group
        .map((s) => s.id)
        .sort()
        .join('+'),
      condition: group[0].condition,
      result: group[0].schools.length
        ? mergeStatements(group, source)
        : {
            kind: 'pending',
            schools: [],
            label: '公告未列共用學校',
            sources: group.map(source),
          },
    }));
    if (remaining.sources.length)
      branches.push({
        id: 'remaining',
        condition: { kind: 'otherwise', text: '其餘' },
        result: remaining,
      });
    result = {
      kind: 'pending',
      conditionLabel:
        unknown[0].condition.summary ||
        unknown
          .map((s) => s.condition.text)
          .filter((x, i, a) => a.indexOf(x) === i)
          .join('／'),
      schools: [...new Set(branches.flatMap((b) => b.result.schools))].sort(),
      label:
        unknown[0].condition.pendingLabel ||
        '待核對：' +
          branches
            .map((b) => b.condition.text + '（' + b.result.label + '）')
            .join('；'),
      branches,
      sources: [
        ...new Map(
          branches
            .flatMap((b) => b.result.sources)
            .map((s) => [s.statementId, s]),
        ).values(),
      ],
    };
  }
  if (!selected.length && !unknown.length) return remaining;
  const larger = statements.filter((s) => rank(s) < top);
  if (larger.length) {
    const lost = larger.filter((b) =>
      b.schools.some((c) => !result.schools.includes(c)),
    );
    if (!lost.length)
      report.sameSchoolRefinements.push({
        unit,
        smallerRows: [
          ...new Set([...selected, ...unknown].map((s) => s.rowId)),
        ].sort(),
        largerRows: [...new Set(larger.map((s) => s.rowId))].sort(),
      });
    for (const broad of lost) {
      const replacing = [...selected, ...unknown].find((s) =>
        s.overrides?.some((o) => o.statementId === broad.id && o.reason),
      );
      if (!replacing)
        throw new Error(
          `rows ${[...selected, ...unknown].map((s) => s.rowId).join(',')}, ${broad.rowId}: 跨校取代未宣告 (${broad.id})`,
        );
      report.crossSchoolOverrides.push({
        unit,
        statementId: replacing.id,
        rowId: replacing.rowId,
        replacedStatementId: broad.id,
        replacedRowId: broad.rowId,
      });
    }
  }
  return result;
}
function resolveGenders(statements, source, report, unit, row) {
  for (const gender of ['male', 'female'])
    if (
      !statements.some(
        (s) => s.condition?.kind !== 'student' || s.condition.gender === gender,
      )
    )
      throw new Error(
        `rows ${statements.map((s) => s.rowId).join(',')}: ${gender} ${unit} 公告未載明`,
      );
  const branches = ['male', 'female'].map((gender) => ({
    condition: { kind: 'student', gender },
    result: resolve(
      statements.filter(
        (s) => s.condition?.kind !== 'student' || s.condition.gender === gender,
      ),
      source,
      report,
      unit,
      row,
    ),
  }));
  function outcome(result) {
    const { sources, ...rest } = result;
    return {
      ...rest,
      ...(rest.branches
        ? {
            branches: rest.branches.map((b) => ({
              ...b,
              result: outcome(b.result),
            })),
          }
        : {}),
    };
  }
  if (key(outcome(branches[0].result)) === key(outcome(branches[1].result)))
    return {
      ...branches[0].result,
      sources: [
        ...new Map(
          branches
            .flatMap((b) => b.result.sources)
            .map((s) => [s.statementId, s]),
        ).values(),
      ],
    };
  return {
    kind: 'byStudent',
    schools: [...new Set(branches.flatMap((b) => b.result.schools))].sort(),
    label: branches
      .map(
        (b) =>
          (b.condition.gender === 'male' ? '男生：' : '女生：') +
          b.result.label,
      )
      .join('；'),
    branches,
    sources: [
      ...new Map(
        branches
          .flatMap((b) => b.result.sources)
          .map((s) => [s.statementId, s]),
      ).values(),
    ],
  };
}
module.exports = {
  matches,
  resolve: resolveGenders,
  rank,
  mergeStatements,
  key,
  schoolKey,
};
