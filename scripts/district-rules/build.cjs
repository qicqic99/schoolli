const { isAddressCondition, normalized } = require('./address.cjs');
const {
  positionKey,
  registrationKey,
  addressKey,
  addressText,
  neighborhoodNumber,
} = require('../region-builder/keys.cjs');
const { resolveVillageName } = require('../region-builder/aliases.cjs');
const {
  validateInventory,
  validateMirrors,
  validateStatements,
  validateAddressDefinitions,
} = require('./validate.cjs');
const { matches, resolve, mergeStatements, key } = require('./resolve.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { sha256 } = require('../region-builder/input.cjs');
const { serialize } = require('../region-builder/package.cjs');
function loadRules(file) {
  const rules = JSON.parse(fs.readFileSync(file));
  for (const key of ['rowInventory', 'fragmentInventory', 'schoolDirectory']) {
    const bytes = fs.readFileSync(
      path.resolve(path.dirname(file), rules[key].file),
    );
    if (sha256(bytes) !== rules[key].sha256)
      throw new Error(`${key}: SHA-256 mismatch`);
    rules[key] = JSON.parse(bytes);
  }
  return rules;
}
function buildRules(input, region, rules) {
  const inventoryReport = validateInventory(rules);
  const all = rules.entries.flatMap((entry) =>
    entry.statements.map((statement) => ({
      ...statement,
      rowId: entry.rowId,
      level: entry.level,
      owner: entry.schoolCode,
      ...(entry.branchName ? { branchName: entry.branchName } : {}),
    })),
  );
  validateStatements(rules, all, input);
  all.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const s of all) {
    s.schools = [...s.schools].sort();
    s.fragmentIds = [...s.fragmentIds].sort();
  }
  validateMirrors(all, region);
  validateAddressDefinitions(all, region);
  const local = all.filter(
    (s) =>
      s.scope.regionCode === region.region.code && s.scope.kind !== 'county',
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
  const rowsByUnit = new Map();
  const aliases = new Map(input.config.aliases.map((alias) => [alias.from, alias]));
  for (const raw of input.addresses) {
    const name = resolveVillageName(raw.village, aliases);
    const v = input.villages.find((v) => v.name === name),
      n = neighborhoodNumber(raw.neighborhood);
    const unit = v.code + '/' + n,
      k = addressKey(
        registrationKey(positionKey(raw), v.code, n),
        addressText(raw),
      );
    if (!rowsByUnit.has(unit)) rowsByUnit.set(unit, []);
    rowsByUnit.get(unit).push({ ...raw, key: k });
  }
  const report = {
    ...inventoryReport,
    rulesWithoutAddresses: [],
    unmappedLocalities: unmappedLocalities.map((s) => ({
      statementId: s.id,
      rowId: s.rowId,
      locality: s.scope.locality,
      records: input.addresses.filter((a) => a.locality === s.scope.locality)
        .length,
    })),
    interpretations: all
      .filter((s) => s.interpretation)
      .map((s) => ({ ...source(s), ...s.interpretation })),
    branchRecords: local
      .filter((s) => isAddressCondition(s.condition))
      .map((s) => ({
        statementId: s.id,
        rowId: s.rowId,
        level: s.level,
        records: 0,
      })),
    fallbackRecords: { primary: 0, junior: 0 },
    addressConditionFailures: [],
    pendingRecords: { primary: 0, junior: 0 },
    unpairedStatements: local.filter((s) => s.unpaired).map(source),
    sameSchoolRefinements: [],
    crossSchoolOverrides: [],
  };
  for (const s of local)
    for (const part of s.scope.neighborhoods || []) {
      const [a, b] = Array.isArray(part) ? part : [part, part];
      for (let n = a; n <= b; n++)
        if (
          !region.villages[s.scope.villageCode]?.neighborhoods.some(
            (x) => x.number === n,
          )
        )
          report.rulesWithoutAddresses.push({
            statementId: s.id,
            rowId: s.rowId,
            unit: s.scope.villageCode + '/' + n,
          });
    }
  for (const v of Object.values(region.villages))
    for (const n of v.neighborhoods) {
      const unit = (districts[v.code + '/' + n.number] = {});
      for (const level of ['primary', 'junior']) {
        const statements = local.filter(
          (s) =>
            s.role === 'primary' &&
            s.level === level &&
            matches(s, region.region.code, v.code, n.number),
        );
        if (!statements.length)
          throw new Error(`${v.code}/${n.number} ${level}: 公告未載明`);
        const unitKey = v.code + '/' + n.number;
        for (const s of statements)
          for (const c of [s.condition, s.necessaryCondition]) {
            if (
              isAddressCondition(c) &&
              c.street !== undefined &&
              !(rowsByUnit.get(unitKey) || []).some(
                (row) => normalized(row.street) === normalized(c.street),
              )
            )
              throw new Error(
                `row ${s.rowId}: 街路段 ${c.street} 在 ${unitKey} 的門牌中不存在`,
              );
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
            const result = resolve(statements, source, report, unitKey, row);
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
            if (!hit.length && result.kind !== 'pending')
              report.fallbackRecords[level]++;
            if (result.kind === 'pending') report.pendingRecords[level]++;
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
          const list = [...branches.values()].sort((a, b) =>
            a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
          );
          unit[level] = {
            kind: 'byAddress',
            schools: [...new Set(list.flatMap((b) => b.result.schools))].sort(),
            label: list.map((b) => b.result.label).join('；'),
            branches: list,
            sources: [
              ...new Map(
                list
                  .flatMap((b) => b.result.sources)
                  .map((s) => [s.statementId, s]),
              ).values(),
            ],
          };
        } else {
          unit[level] = resolve(statements, source, report, unitKey);
          if (unit[level].kind === 'pending')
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
  for (const s of all.filter((s) => s.scope.regionCode === region.region.code))
    for (const o of s.overrides || []) {
      if (
        !report.crossSchoolOverrides.some(
          (x) =>
            x.statementId === s.id && x.replacedStatementId === o.statementId,
        )
      )
        throw new Error(`row ${s.rowId}: 未使用的取代 ${o.statementId}`);
    }
  const { generation, ...content } = region;
  const result = {
    ...content,
    districts,
    ...(Object.keys(addressDistricts).length ? { addressDistricts } : {}),
    unmappedLocalities,
    rules: [
      {
        announcementId: rules.announcement.id,
        sourceSha256: rules.announcement.sha256,
        statementsSha256: sha256(
          serialize([...local].sort((a, b) => (a.id < b.id ? -1 : 1))),
        ),
      },
    ],
    schoolCodes: [
      ...new Set(local.flatMap((s) => [s.owner, ...s.schools])),
    ].sort(),
  };
  result.generation = sha256(serialize(result));
  return { region: result, report };
}
module.exports = { loadRules, buildRules };
