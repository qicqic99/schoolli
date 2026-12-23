const { createRulesReport } = require('./report.cjs');
const { isAddressCondition, normalized } = require('./address.cjs');
const { validateInventory, validateMirrors, validateStatements, validateAddressDefinitions } = require('./validate.cjs');
const { matches, resolveDistrict, mergeStatements, key } = require('./resolve.cjs');
const { isLocalScope } = require('./scopes.cjs');
const { neighborhoodSet } = require('./neighborhood-set.cjs');
const { compareIds, branchSources } = require('./results.cjs');
const { buildAddressIndex } = require('./address-index.cjs');
// Count a registration once whenever an applicable student outcome still needs confirmation.
function hasPendingResult(result) {
  return result.kind === 'pending' ||
    (result.kind === 'byStudent' && result.branches.some(branch => hasPendingResult(branch.result)));
}
function buildDistricts(input, rules) {
  const inventoryReport = validateInventory(rules);
  const all = rules.entries.flatMap((entry) =>
    entry.statements.map((statement) => ({
      ...statement,
      rowId: entry.rowId,
      level: entry.level,
      owner: entry.schoolCode,
      ...(entry.branchName ? { branchName: entry.branchName } : {}),
      // The announcement names a school that the MOE directory lacks, so the statement has no code.
      ...(entry.unlistedSchool && entry.unlistedSchool.sourceRowId === statement.sourceRowId
        ? { unlistedSchool: true } : {}),
    })),
  );
  validateStatements(rules, all, input);
  all.sort(compareIds);
  for (const s of all) {
    s.schools = [...s.schools].sort();
    s.fragmentIds = [...s.fragmentIds].sort();
  }
  const { rowsByUnit, neighborhoodsByVillage } = buildAddressIndex(input);
  validateMirrors(all, input.config.region.code, neighborhoodsByVillage);
  validateAddressDefinitions(all, input.config.region.code);
  const local = all.filter(
    (s) => isLocalScope(s.scope, input.config.region.code),
  );
  const source = (s) => ({
    announcementId: rules.announcement.id,
    statementId: s.id,
    rowId: s.rowId,
    page: s.page,
    sourceText: s.sourceText,
  });
  const unmappedLocalities = local
    .filter((s) => s.scope.kind === 'unmapped')
    .map((s) => ({ ...s, sources: [source(s)] }));
  const districts = {},
    addressDistricts = {};
  const report = createRulesReport({ inventoryReport, unmappedLocalities, input, all, local, source });
  const gaps = require('./announcement-gaps.cjs').localAnnouncementGaps(rules, input.config.region.code);
  for (const statement of local)
    for (const number of neighborhoodSet(statement.scope.neighborhoods || []).expand())
      if (!neighborhoodsByVillage.get(statement.scope.villageCode)?.has(number))
        report.rulesWithoutAddresses.push({ statementId: statement.id, rowId: statement.rowId,
          unit: statement.scope.villageCode + '/' + number });
  for (const s of local.filter(s => s.role === 'primary')) {
    for (const condition of [s.condition, s.necessaryCondition]) {
      if (!isAddressCondition(condition) || condition.street === undefined) continue;
      const street = normalized(condition.street);
      const found = [...rowsByUnit].some(([unit, rows]) => {
        const [village, number] = unit.split('/');
        return matches(s, input.config.region.code, village, Number(number)) &&
          rows.some(row => normalized(row.street) === street);
      });
      if (!found) throw new Error(`row ${s.rowId}: 街路段 ${condition.street} 在公告範圍的門牌中不存在`);
    }
  }
  for (const [villageCode, numbers] of neighborhoodsByVillage)
    for (const number of numbers) {
      const unit = (districts[villageCode + '/' + number] = {});
      for (const level of ['primary', 'junior']) {
        const statements = local.filter(
          (s) =>
            s.role === 'primary' &&
            s.level === level &&
            matches(s, input.config.region.code, villageCode, number),
        );
        const unitKey = villageCode + '/' + number;
        if (!statements.length) {
          const declarations = gaps.filter((gap) => gap.level === level &&
            matches(gap, input.config.region.code, villageCode, number));
          if (declarations.length !== 1)
            throw new Error(`${unitKey} ${level}: 公告未載明 (requires one announcementGap)`);
          const gap = declarations[0];
          const records = (rowsByUnit.get(unitKey) || []).length;
          gap.actualRecords += records;
          gap.units.push(unitKey);
          unit[level] = { kind: 'pending', schools: [], label: '公告未載明', sources: [], branches: [],
            announcementGap: { id: gap.id, announcementId: rules.announcement.id, pages: gap.pages, reason: gap.reason } };
          report.pendingRecords[level] += records;
          continue;
        }
        if (
          statements.some(
            (s) => isAddressCondition(s.condition) || s.necessaryCondition,
          )
        ) {
          const branches = new Map(),
            definitions = new Map();
          for (const s of statements.filter((s) =>
            isAddressCondition(s.condition),
          )) {
            const k = key({
              condition: s.condition,
              schools: [...s.schools].sort(),
            });
            if (!definitions.has(k)) definitions.set(k, []);
            definitions.get(k).push(s);
          }
          for (const group of definitions.values()) {
            const id = group
              .map((s) => s.id)
              .sort()
              .join('+');
            branches.set(id, {
              id,
              condition: group[0].condition,
              result: mergeStatements(group, source),
            });
          }
          for (const row of rowsByUnit.get(unitKey) || []) {
            const result = resolveDistrict(statements, { source, report, unit: unitKey, row });
            const ids = result.sources.map((s) => s.statementId).sort();
            const id = ids.join('+') || 'unmentioned';
            if (!branches.has(id))
              branches.set(id, {
                id,
                condition: statements.find(
                  (s) => ids.includes(s.id) && isAddressCondition(s.condition),
                )?.condition || { kind: 'otherwise' },
                result,
              });
            (addressDistricts[row.key] ??= {})[level] = id;
            const hit = statements.filter(
              (s) => ids.includes(s.id) && isAddressCondition(s.condition),
            );
            if (!hit.length && !hasPendingResult(result))
              report.fallbackRecords[level]++;
            if (hasPendingResult(result)) report.pendingRecords[level]++;
            for (const s of hit) {
              let count = report.branchRecords.find(
                (x) => x.statementId === s.id,
              );
              if (!count)
                report.branchRecords.push(
                  (count = {
                    statementId: s.id,
                    rowId: s.rowId,
                    level,
                    records: 0,
                  }),
                );
              count.records++;
            }
          }
          const list = [...branches.values()].sort(compareIds);
          unit[level] = {
            kind: 'byAddress',
            schools: [...new Set(list.flatMap((b) => b.result.schools))].sort(),
            label: list.map((b) => b.result.label).join('；'),
            branches: list,
            sources: branchSources(list),
          };
        } else {
          unit[level] = resolveDistrict(statements, { source, report, unit: unitKey });
          if (hasPendingResult(unit[level]))
            report.pendingRecords[level] += (
              rowsByUnit.get(unitKey) || []
            ).length;
        }
      }
    }
  for (const name of [
    'sameSchoolRefinements',
    'crossSchoolOverrides',
    'addressConditionFailures',
  ])
    report[name] = [
      ...new Map(report[name].map((x) => [JSON.stringify(x), x])).values(),
    ];
  for (const s of all.filter((s) => s.scope.regionCode === input.config.region.code))
    for (const o of s.overrides || []) {
      if (
        !report.crossSchoolOverrides.some(
          (x) =>
            x.statementId === s.id && x.replacedStatementId === o.statementId,
        )
      )
        throw new Error(`row ${s.rowId}: 未使用的取代 ${o.statementId}`);
    }
  for (const gap of gaps)
    if (!gap.units.length || gap.actualRecords !== gap.expectedRecords)
      throw new Error(`announcementGap ${gap.id}: expected ${gap.expectedRecords}, actual ${gap.actualRecords}; unused or count mismatch`);
  if (gaps.length) report.announcementGaps = gaps;
  return { districts, addressDistricts, unmappedLocalities, local, report, gaps };
}
module.exports = { buildDistricts };
