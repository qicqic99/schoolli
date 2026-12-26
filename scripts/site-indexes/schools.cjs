const { positionKey: rowPositionKey, addressText } = require('../region-builder/keys.cjs');
const { registrations } = require('../../src/site/region-keys.js');
const { normalized } = require('../district-rules/address.cjs');
function normalizedSiteAddress(value) {
  return normalized(value).replaceAll('-', '之').replaceAll('台', '臺');
}
function schoolKey(school) {
  return school.code + '/' + school.level;
}
function completeness(school, rules, packages, countyName) {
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
    return result('optional', countyName.endsWith('市') ? '全市可自由轉入' : '全縣可自由轉入');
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
// A street or locality can itself contain 里 or 村. Only parse the part
// preceding the matched doorplate, or the directory prefix of an explicit alias.
function administrativePrefix(text, full = true) {
  const pattern = full
    ? /^(?:([^0-9號]+[村里]))?(?:第?([0-9一二三四五六七八九十百零〇兩]+)鄰)?$/
    : /^(?:([^0-9號]+?[村里]))?(?:第?([0-9一二三四五六七八九十百零〇兩]+)鄰)?/;
  const match = pattern.exec(text);
  if (!match) return null;
  const digits = '零一二三四五六七八九';
  let neighborhood = null;
  if (match[2]) {
    const value = match[2].replaceAll('〇', '零').replaceAll('兩', '二');
    if (/^\d+$/.test(value)) neighborhood = Number(value);
    else {
      let total = 0, part = 0;
      for (const char of value) {
        if (char === '百' || char === '十') {
          total += (part || 1) * (char === '百' ? 100 : 10);
          part = 0;
        } else part = part * 10 + digits.indexOf(char);
      }
      neighborhood = total + part;
    }
  }
  return { village: match[1] || '', neighborhood };
}
function agreesWithRegistration(prefix, hit) {
  return (!prefix.village || prefix.village === normalizedSiteAddress(hit.villageName)) &&
    (prefix.neighborhood === null || prefix.neighborhood === hit.neighborhood);
}
function verifyReviewedAddress(school, mapping, source, hits) {
  const keys = hits.map(hit => hit.addressKey).sort();
  const rows = source.input.addresses.filter(row => mapping.sourceRows?.includes(row.sourceRow));
  const matchedKeys = new Set();
  for (const row of rows) {
    const village = source.input.config.aliases.find(alias => alias.from === row.village)?.to || row.village;
    const hit = hits.find(hit => rowPositionKey(row) === hit.positionKey &&
      village === hit.villageName && Number(row.neighborhood) === hit.neighborhood &&
      normalizedSiteAddress(addressText(row)) === hit.address);
    if (!hit) throw new Error(`schoolAddressMappings ${schoolKey(school)}: stale source or address keys`);
    matchedKeys.add(hit.addressKey);
  }
  if (!Array.isArray(mapping.sourceRows) || !rows.length || rows.length !== mapping.sourceRows.length ||
      matchedKeys.size !== keys.length || !mapping.evidence?.url || !mapping.evidence.quote ||
      !mapping.evidence.reviewDate || !mapping.evidence.pointType ||
      mapping.sourceSha256 !== source.input.sources.addresses.sha256 ||
      !Array.isArray(mapping.expectedAddressKeys) ||
      JSON.stringify(keys) !== JSON.stringify([...mapping.expectedAddressKeys].sort()))
    throw new Error(`schoolAddressMappings ${schoolKey(school)}: stale source or address keys`);
}
function listDoorplates(data) {
  const rows = [];
  for (const { positionKey, site: registrationKey, registration, villageCode, neighborhood } of registrations(data))
    for (const addressKey of Object.keys(registration.addresses))
      rows.push({ addressKey, registrationKey, positionKey, villageCode, neighborhood,
        text: normalizedSiteAddress(addressKey.slice(registrationKey.length + 1)) });
  return rows;
}
function resolveSite(school, region, address, packages, mapping, doorplatesOf) {
  const source = packages.find((p) => p.data.region.code === region.code);
  if (!source) return { site: null, siteStatus: { status: 'uncollected', label: '校址尚未收錄' } };
  const directoryAddress = address;
  if (mapping) address = normalizedSiteAddress(mapping.address);
  const reviewed = mapping && (mapping.expectedAddressKeys || mapping.sourceSha256 || mapping.evidence);
  const originalPrefix = mapping ? administrativePrefix(directoryAddress, false) : null;
  const hits = [];
  let villageConflict = false;
  const conflicts = [];
  for (const { addressKey, registrationKey, positionKey, villageCode, neighborhood, text } of doorplatesOf(source)) {
    if (!address.endsWith(text)) continue;
    const prefix = administrativePrefix(address.slice(0, address.length - text.length));
    if (!prefix) continue;
    const [x, y] = positionKey.split('_').map(Number);
    const hit = {
      addressKey,
      registrationKey,
      positionKey,
      x,
      y,
      villageCode,
      villageName: source.data.villages[villageCode].name,
      neighborhood: Number(neighborhood),
      address: text,
    };
    const directoryPrefix = originalPrefix || prefix;
    if (agreesWithRegistration(prefix, hit) && (reviewed || agreesWithRegistration(directoryPrefix, hit)))
      hits.push(hit);
    else {
      conflicts.push(hit);
      if (directoryPrefix.village && directoryPrefix.village !== normalizedSiteAddress(hit.villageName))
        villageConflict = true;
    }
  }
  const count = hits.length + conflicts.length;
  if (mapping && count !== mapping.expectedCount)
    throw new Error(`schoolAddressMappings ${schoolKey(school)}: expected ${mapping.expectedCount}, actual ${count}`);
  if (reviewed) verifyReviewedAddress(school, mapping, source, hits);
  if (!hits.length && conflicts.length) {
    return { site: null, siteStatus: { status: 'unmatched', label: '校址未對應',
      reason: villageConflict
        ? '名錄與門牌村里不符，位置待確認' : '名錄與門牌鄰別不符，位置待確認',
      ...(mapping ? { addressMapping: { ...mapping, actualCount: count } } : {}),
      candidates: conflicts.map(({ x, y, ...hit }) => hit) } };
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
function buildSchools(directory, administration, rules, packages,
  reviewedAddresses = require('../../data/school-directory/reviewed-site-addresses.json')) {
  const addressMappings = new Map();
  for (const p of packages) {
    const mappings = p.input?.config.schoolAddressMappings ?? [];
    if (!Array.isArray(mappings)) throw new Error('schoolAddressMappings must be an array');
    const seen = new Set();
    const reviewed = reviewedAddresses.filter(m => m.regionCode === p.data.region.code);
    for (const mapping of [...mappings, ...reviewed]) {
      const key = mapping.schoolCode + '/' + mapping.level;
      const school = directory.schools.find(s => schoolKey(s) === key);
      if (!school || seen.has((mapping.regionCode || '') + key) || school.address !== mapping.directoryAddress ||
          (mapping.directorySha256 && directory.sources?.directories?.find(d => d.id === school.directorySource)?.sha256 !== mapping.directorySha256) ||
          addressWithoutRegion(school, administration).region.code !== p.data.region.code ||
          typeof mapping.address !== 'string' || !mapping.address.trim() ||
          typeof mapping.reason !== 'string' || !mapping.reason.trim() ||
          !Number.isSafeInteger(mapping.expectedCount) || mapping.expectedCount < 1)
        throw new Error(`schoolAddressMappings ${key}: invalid, stale or unused declaration`);
      seen.add((mapping.regionCode || '') + key);
      addressMappings.set(key, mapping);
    }
  }
  // Visit schools region by region so only one region's doorplates are listed at a time.
  let listed = null;
  const doorplatesOf = (source) => {
    if (listed?.source !== source) listed = { source, rows: listDoorplates(source.data) };
    return listed.rows;
  };
  const located = directory.schools
    .map((school) => ({ school, ...addressWithoutRegion(school, administration) }))
    .sort((a, b) => a.region.code.localeCompare(b.region.code));
  const schools = located.map(({ school, region, address }) => {
    const reviewed = rules
      .flatMap((r) => r.directory)
      .find((s) => schoolKey(s) === schoolKey(school));
    const countyName = administration.counties.find(c => c.code === school.countyCode).name;
    return {
      ...school,
      countyName,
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
      ...resolveSite(school, region, address, packages, addressMappings.get(schoolKey(school)), doorplatesOf),
      completeness: completeness(school, rules, packages, countyName),
    };
  });
  schools.sort((a, b) => schoolKey(a).localeCompare(schoolKey(b)));
  return { formatVersion: 1, sources: directory.sources, schools };
}
module.exports = { buildSchools, administrativePrefix, normalizedSiteAddress };
