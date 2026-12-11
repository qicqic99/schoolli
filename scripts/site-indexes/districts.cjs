function membership(result, code) {
  if (!result.schools.includes(code)) return null;
  if (result.kind === 'pending') return 'pending';
  if (result.kind === 'byStudent') {
    const states = result.branches.map((b) => membership(b.result, code));
    return states.includes('belonging')
      ? 'belonging'
      : states.includes('pending')
        ? 'pending'
        : null;
  }
  return 'belonging';
}
function buildSchoolDistricts(registry, packages, rules) {
  const schools = new Map(
    registry.schools.map((s) => [
      s.code + '/' + s.level,
      {
        code: s.code,
        level: s.level,
        countyCode: s.countyCode,
        completeness: s.completeness,
        rows: [],
        unmappedLocalities: [],
      },
    ]),
  );
  for (const { data: p } of packages) {
    const counts = new Map();
    for (const position of Object.values(p.positions))
      for (const [registrationKey, registration] of Object.entries(
        position.registrations,
      )) {
        const [, villageCode, number] = registrationKey.split('~'),
          unit = villageCode + '/' + number;
        if (!counts.has(unit)) counts.set(unit, new Map());
        const totals = counts.get(unit);
        for (const [addressKey, records] of Object.entries(
          registration.addresses,
        ))
          for (const level of ['primary', 'junior']) {
            let result = p.districts[unit][level];
            if (result.kind === 'byAddress') {
              const branchId = p.addressDistricts?.[addressKey]?.[level];
              result = result.branches.find((b) => b.id === branchId)?.result;
              if (!result)
                throw new Error(
                  `${p.region.code} ${addressKey} ${level}: missing address branch ${branchId}`,
                );
            }
            for (const code of result.schools) {
              const key = code + '/' + level;
              if (!totals.has(key))
                totals.set(key, { belonging: 0, pending: 0 });
              const state = membership(result, code);
              if (state) totals.get(key)[state] += records;
            }
          }
      }
    for (const [unit, levels] of Object.entries(p.districts)) {
      const [villageCode, number] = unit.split('/'),
        village = p.villages[villageCode];
      const stats = village.neighborhoods.find(
        (n) => n.number === Number(number),
      );
      for (const [level, result] of Object.entries(levels))
        for (const code of result.schools) {
          const school = schools.get(code + '/' + level);
          if (!school)
            throw new Error(
              `${p.region.code} ${unit}: school ${code}/${level} absent from registry`,
            );
          school.rows.push({
            regionCode: p.region.code,
            villageCode,
            villageName: village.name,
            neighborhood: Number(number),
            result,
            positions: stats.positions,
            painted: stats.painted,
            records: {
              total: stats.records,
              ...(counts.get(unit)?.get(code + '/' + level) || {
                belonging: 0,
                pending: 0,
              }),
            },
          });
        }
    }
  }
  for (const rule of rules)
    for (const entry of rule.entries)
      for (const statement of entry.statements.filter(
        (s) => s.scope.kind === 'unmapped',
      )) {
        for (const code of new Set([entry.schoolCode, ...statement.schools])) {
          const school = schools.get(code + '/' + entry.level);
          if (!school)
            throw new Error(
              `row ${entry.rowId}: unknown school ${code}/${entry.level}`,
            );
          school.unmappedLocalities.push({
            ...statement,
            announcementId: rule.announcement.id,
            rowId: entry.rowId,
            level: entry.level,
            ...(entry.branchName ? { branchName: entry.branchName } : {}),
          });
        }
      }
  const counties = {};
  for (const school of schools.values()) {
    school.rows.sort(
      (a, b) =>
        a.regionCode.localeCompare(b.regionCode) ||
        a.villageCode.localeCompare(b.villageCode) ||
        a.neighborhood - b.neighborhood,
    );
    (counties[school.countyCode] ??= {
      formatVersion: 1,
      countyCode: school.countyCode,
      schools: [],
    }).schools.push(school);
  }
  return counties;
}
module.exports = { buildSchoolDistricts };
