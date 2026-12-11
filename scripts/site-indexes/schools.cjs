const { normalized } = require('../district-rules/address.cjs');
function schoolKey(school) {
  return school.code + '/' + school.level;
}
function completeness(school, rules, packages) {
  const references = [];
  for (const rule of rules)
    for (const entry of rule.entries) {
      if (entry.level !== school.level) continue;
      const statements = entry.statements.filter(
        (s) => entry.schoolCode === school.code || s.schools.includes(school.code),
      );
      if (entry.schoolCode === school.code || statements.length)
        references.push({ rule, entry, statements });
    }
  const result = (status, label, reasons = []) => ({ status, label, reasons });
  if (!references.length) return result('uncollected', '學區尚未收錄');
  const statements = references.flatMap((r) => r.statements);
  if (statements.length && statements.every((s) => s.role === 'optional'))
    return result('optional', '全縣可自由轉入');
  const announcements = [
    ...new Map(
      references.map((r) => [r.rule.announcement.id, r.rule]),
    ).values(),
  ];
  const versions = new Set(
    packages
      .filter(
        (p) =>
          Object.values(p.data.districts).some((unit) =>
            unit[school.level]?.schools.includes(school.code),
          ) ||
          p.data.unmappedLocalities.some(
            (s) =>
              s.level === school.level &&
              (s.owner === school.code || s.schools.includes(school.code)),
          ),
      )
      .flatMap((p) =>
        p.data.rules.map((r) => r.announcementId + '/' + r.sourceSha256),
      ),
  );
  if (
    statements.some((s) => s.crossCounty) ||
    announcements.length > 1 ||
    versions.size > 1
  )
    return result('unconfirmed', '未確認');
  const reasons = [];
  const collected = new Set(packages.map((p) => p.data.region.code));
  if (
    announcements.some((r) =>
      r.announcement.regions.some((code) => !collected.has(code)),
    )
  )
    reasons.push('只列已收錄地區');
  if (announcements.some((r) => !r.complete)) reasons.push('公告尚未全部轉寫');
  if (statements.some((s) => s.scope.kind === 'unmapped'))
    reasons.push('有對不到村里的範圍');
  return reasons.length
    ? result('incomplete', '不完整', reasons)
    : result('complete', '完整');
}
function addressWithoutRegion(school, administration) {
  const county = administration.counties.find(
    (c) => c.code === school.countyCode,
  );
  let address = normalized(school.address)
    .replace(/^\[\d+\]/, '')
    .replaceAll('台', '臺');
  if (address.startsWith(county.name))
    address = address.slice(county.name.length);
  const regions = administration.regions.filter(
    (r) => r.countyCode === school.countyCode && address.startsWith(r.name),
  );
  if (regions.length !== 1)
    throw new Error(
      `school ${schoolKey(school)}: ambiguous address region ${school.address}`,
    );
  return {
    region: regions[0],
    address: address.slice(regions[0].name.length).replaceAll('-', '之'),
  };
}
function resolveSite(school, region, address, packages) {
  const source = packages.find((p) => p.data.region.code === region.code);
  if (!source) return null;
  const hits = [];
  for (const [positionKey, position] of Object.entries(source.data.positions))
    for (const [registrationKey, registration] of Object.entries(
      position.registrations,
    ))
      for (const addressKey of Object.keys(registration.addresses)) {
        const text = normalized(
          addressKey.slice(registrationKey.length + 1),
        ).replaceAll('-', '之');
        if (!address.endsWith(text)) continue;
        const prefix = address.slice(0, address.length - text.length);
        if (
          prefix &&
          !/^[^路街段巷弄號]+[村里](?:\d+鄰)?$/.test(prefix) &&
          !/^\d+鄰$/.test(prefix)
        )
          continue;
        const [, villageCode, neighborhood] = registrationKey.split('~');
        const [x, y] = positionKey.split('_').map(Number);
        hits.push({
          addressKey,
          registrationKey,
          positionKey,
          x,
          y,
          villageCode,
          villageName: source.data.villages[villageCode].name,
          neighborhood: Number(neighborhood),
          address: text,
        });
      }
  if (hits.length !== 1)
    throw new Error(
      `school ${schoolKey(school)} in ${region.code}: school address must match exactly one address key; found ${hits.length}: ${school.address}`,
    );
  return hits[0];
}
function buildSchools(directory, administration, rules, packages) {
  const schools = directory.schools.map((school) => {
    const { region, address } = addressWithoutRegion(school, administration);
    const reviewed = rules
      .flatMap((r) => r.directory)
      .find((s) => schoolKey(s) === schoolKey(school));
    return {
      ...school,
      countyName: administration.counties.find(
        (c) => c.code === school.countyCode,
      ).name,
      regionCode: region.code,
      regionName: region.name,
      branchNames: [
        ...new Set(
          rules
            .flatMap((r) => r.entries)
            .filter(
              (e) => e.schoolCode === school.code && e.level === school.level,
            )
            .map((e) => e.branchName)
            .filter(Boolean),
        ),
      ].sort(),
      shortName:
        reviewed?.shortName ||
        school.name.replace(/^(?:國立|市立|縣立|私立)/, ''),
      site: resolveSite(school, region, address, packages),
      completeness: completeness(school, rules, packages),
    };
  });
  schools.sort((a, b) => schoolKey(a).localeCompare(schoolKey(b)));
  return { formatVersion: 1, sources: directory.sources, schools };
}
module.exports = { buildSchools };
