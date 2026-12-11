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
  if (!source) return { site: null, siteStatus: { status: 'uncollected', label: '校址尚未收錄' } };
  const mapping = source.input?.config.schoolAddressMappings?.find((m) =>
    m.schoolCode === school.code && m.level === school.level);
  if (mapping) address = normalized(mapping.address).replaceAll('-', '之').replaceAll('台', '臺');
  let hits = [];
  for (const [positionKey, position] of Object.entries(source.data.positions))
    for (const [registrationKey, registration] of Object.entries(
      position.registrations,
    ))
      for (const addressKey of Object.keys(registration.addresses)) {
        const text = normalized(
          addressKey.slice(registrationKey.length + 1),
        ).replaceAll('-', '之').replaceAll('台', '臺');
        if (!address.endsWith(text)) continue;
        const prefix = address.slice(0, address.length - text.length);
        if (
          prefix &&
          !/^[^\d號]+[村里](?:[\d一二三四五六七八九十百]+鄰)?$/.test(prefix) &&
          !/^[\d一二三四五六七八九十百]+鄰$/.test(prefix)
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
  if (mapping && hits.length !== mapping.expectedCount)
    throw new Error(`schoolAddressMappings ${schoolKey(school)}: expected ${mapping.expectedCount}, actual ${hits.length}`);
  if (new Set(hits.map((hit) => hit.positionKey)).size > 1) {
    const named = Object.values(source.data.villages).filter((v) =>
      address.startsWith(normalized(v.name).replaceAll('台', '臺')));
    if (named.length === 1) hits = hits.filter((hit) => hit.villageCode === named[0].code);
  }
  if (new Set(hits.map((hit) => hit.positionKey)).size !== 1)
    return { site: null, siteStatus: { status: 'unmatched', label: '校址未對應',
      reason: hits.length ? '門牌對應多個位置' : '找不到相符門牌',
      candidates: hits.map(({ x, y, ...hit }) => hit) } };
  hits.sort((a, b) => a.addressKey.localeCompare(b.addressKey));
  return { site: { ...hits[0], ...(hits.length > 1 ? { addressKeys: hits.map((hit) => hit.addressKey),
    registrations: hits.map((hit) => ({ registrationKey: hit.registrationKey, villageCode: hit.villageCode,
      villageName: hit.villageName, neighborhood: hit.neighborhood })) } : {}) },
    siteStatus: { status: 'resolved', label: '校址已對應', ...(mapping ? { addressMapping: { ...mapping, actualCount: hits.length } } : {}) } };
}
function buildSchools(directory, administration, rules, packages) {
  for (const p of packages) {
    const mappings = p.input?.config.schoolAddressMappings ?? [];
    if (!Array.isArray(mappings)) throw new Error('schoolAddressMappings must be an array');
    const seen = new Set();
    for (const mapping of mappings) {
      const key = mapping.schoolCode + '/' + mapping.level;
      const school = directory.schools.find(s => schoolKey(s) === key);
      if (!school || seen.has(key) || school.address !== mapping.directoryAddress ||
          addressWithoutRegion(school, administration).region.code !== p.data.region.code ||
          typeof mapping.address !== 'string' || !mapping.address.trim() ||
          typeof mapping.reason !== 'string' || !mapping.reason.trim() ||
          !Number.isSafeInteger(mapping.expectedCount) || mapping.expectedCount < 1)
        throw new Error(`schoolAddressMappings ${key}: invalid, stale or unused declaration`);
      seen.add(key);
    }
  }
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
      ...resolveSite(school, region, address, packages),
      completeness: completeness(school, rules, packages),
    };
  });
  schools.sort((a, b) => schoolKey(a).localeCompare(schoolKey(b)));
  return { formatVersion: 1, sources: directory.sources, schools };
}
module.exports = { buildSchools };
