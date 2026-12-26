const { isDeepStrictEqual } = require('node:util');
const { sha256 } = require('../region-builder/input.cjs');
const { polygonsOf } = require('../region-builder/geometry.cjs');
const {
  fromCrs84,
  toCrs84,
  pointSegmentDistance,
} = require('../estimated-neighborhoods/coordinates.cjs');
const { buildAddressIndex } = require('../district-rules/address-index.cjs');
const { createExtentMatcher, locateByExtent } = require('./extents.cjs');

const branchIds = {
  五榔分校: 'wulang',
  海豐分校: 'haifeng',
  許厝分校: 'xucuo',
  育英分校: 'yuying',
  湖口分校: 'hukou',
  過港分校: 'guogang',
  和安分校: 'hean',
};
function campusId(name) {
  return branchIds[name] || 'branch-' + sha256(name).slice(0, 16);
}
function siteKeys(site) {
  // A point taken from a campus polygon has no registered doorplate.
  return site?.addressKey ? [...(site.addressKeys || [site.addressKey])].sort() : [];
}
function addressSite(keys, data) {
  if (!keys.length) return null;
  const hits = keys.map((addressKey) => {
    const [positionKey, villageCode, rawNumber, ...text] =
      addressKey.split('~');
    const registrationKey = [positionKey, villageCode, rawNumber].join('~');
    const registration =
      data.positions[positionKey]?.registrations[registrationKey];
    if (!registration?.addresses[addressKey])
      throw Error('unknown address key ' + addressKey);
    const [x, y] = positionKey.split('_').map(Number);
    const villageName = data.villages[villageCode].name;
    return {
      addressKey,
      positionKey,
      registrationKey,
      villageCode,
      villageName,
      neighborhood: Number(rawNumber),
      address: text.join('~'),
      x,
      y,
    };
  });
  if (
    new Set(keys).size !== keys.length ||
    hits.some((h) => h.positionKey !== hits[0].positionKey)
  )
    throw Error('campus requires unique address keys at one position');
  return {
    ...hits[0],
    ...(hits.length > 1
      ? {
          addressKeys: keys,
          registrations: hits.map(
            ({ registrationKey, villageCode, villageName, neighborhood }) => ({
              registrationKey,
              villageCode,
              villageName,
              neighborhood,
            }),
          ),
        }
      : {}),
  };
}
function ringContains([x, y], ring) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = ring[i - 1],
      [c, d] = ring[i];
    if (b > y !== d > y && x < a + ((y - b) * (c - a)) / (d - b))
      inside = !inside;
  }
  return inside;
}
function villageBoundaries(packages) {
  return packages.flatMap((p) =>
    p.input.villages.map(({ code, name, regionCode, geometry }) => {
      const polygons = polygonsOf(geometry);
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (const polygon of polygons)
        for (const ring of polygon)
          for (const [x, y] of ring) {
            bounds[0] = Math.min(bounds[0], x);
            bounds[1] = Math.min(bounds[1], y);
            bounds[2] = Math.max(bounds[2], x);
            bounds[3] = Math.max(bounds[3], y);
          }
      return {
        code,
        name,
        regionCode,
        regionName: p.data.region.name,
        bounds,
        polygons,
      };
    }),
  );
}
function containingVillages(site, boundaries) {
  if (!site) return [];
  const point = toCrs84([site.x, site.y]);
  return boundaries
    .filter(
      ({ bounds: [a, b, c, d], polygons }) =>
        point[0] >= a &&
        point[0] <= c &&
        point[1] >= b &&
        point[1] <= d &&
        polygons.some(
          ([outer, ...holes]) =>
            ringContains(point, outer) &&
            !holes.some((r) => ringContains(point, r)),
        ),
    )
    .map(({ code, name, regionCode, regionName }) => ({
      code,
      name,
      regionCode,
      regionName,
    }));
}
function registrationDistances(site, containing, boundaries) {
  if (!site?.addressKey) return [];
  const codes = new Set(
    (site.registrations || [site]).map((r) => r.villageCode),
  );
  return [...codes].map((villageCode) => {
    if (containing.some((v) => v.code === villageCode))
      return { villageCode, outsideMeters: 0 };
    const village = boundaries.find((v) => v.code === villageCode);
    if (!village) throw Error('missing full village boundary ' + villageCode);
    let distance = Infinity;
    for (const polygon of village.polygons)
      for (const ring of polygon) {
        let previous = fromCrs84(ring[0]);
        for (const coord of ring.slice(1)) {
          const current = fromCrs84(coord);
          distance = Math.min(
            distance,
            pointSegmentDistance([site.x, site.y], previous, current),
          );
          previous = current;
        }
      }
    return { villageCode, outsideMeters: Number(distance.toFixed(2)) };
  });
}
function collectAddressRows(packages, rows) {
  for (const p of packages) {
    const regionRows = rows.filter(
      (row) => row.regionCode === p.data.region.code,
    );
    const wanted = new Map();
    for (const row of regionRows) {
      row.addressRows = [];
      const keys = new Set([
        ...siteKeys(row.site),
        ...row.expected.matchedAddressKeys,
        ...(row.siteStatus.candidates || []).map((c) => c.addressKey),
      ]);
      for (const key of keys) {
        if (!wanted.has(key)) wanted.set(key, []);
        wanted.get(key).push(row);
      }
    }
    if (!wanted.size) continue;
    for (const records of buildAddressIndex(p.input).rowsByUnit.values())
      for (const record of records)
        for (const row of wanted.get(record.key) || [])
          row.addressRows.push(record);
  }
}
function validEvidence(e) {
  if (
    !e ||
    typeof e.quote !== 'string' ||
    !e.quote.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(e.date)
  )
    return false;
  const date = new Date(e.date + 'T00:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== e.date)
    return false;
  try {
    return ['http:', 'https:'].includes(new URL(e.url).protocol);
  } catch {
    return false;
  }
}
function verifyCampusAddress(review, site, school, data) {
  const {
    normalizedSiteAddress,
    administrativePrefix,
  } = require('./schools.cjs');
  if (typeof review.address !== 'string' || !review.address.trim())
    throw Error('missing campus address');
  let address = normalizedSiteAddress(
    review.matchedAddress ?? review.address,
  ).replace(/^\[\d+\]/, '');
  for (const prefix of [school.countyName, school.regionName])
    if (prefix && address.startsWith(prefix))
      address = address.slice(prefix.length);
  const keys = siteKeys(site),
    primaryText = normalizedSiteAddress(site.address);
  if (
    !address.endsWith(primaryText) ||
    !administrativePrefix(address.slice(0, address.length - primaryText.length))
  )
    throw Error(
      'campus address does not match selected doorplate ' +
        school.code +
        '/' +
        review.id,
    );
  const all = Object.values(data.positions[site.positionKey].registrations)
    .flatMap((reg) => Object.keys(reg.addresses))
    .filter(
      (key) =>
        normalizedSiteAddress(key.split('~').slice(3).join('~')) ===
        primaryText,
    )
    .sort();
  if (!isDeepStrictEqual(keys, all))
    throw Error('campus requires all matching registrations');
}
function expectedFor(school, sources, keys, matchedKeys) {
  return {
    directoryAddress: school.address,
    directorySha256: sources.directory?.sha256,
    addressSha256: sources.addresses?.sha256,
    villageSha256: sources.villages?.sha256,
    addressKeys: keys,
    matchedAddressKeys: matchedKeys,
  };
}
/**
 * `extents` optionally supplies the official campus polygons as
 * `{ snapshot, administration, reviews }`. Without it only doorplates locate a campus.
 */
function applyCampusReviews(registry, packages, reviews, baseline, extents) {
  const regions = new Map(packages.map((p) => [p.data.region.code, p]));
  const boundaries = villageBoundaries(packages);
  const matchExtents = extents && createExtentMatcher({
    ...extents,
    schools: registry.schools,
    regionOf: ([x, y]) => containingVillages({ x, y }, boundaries)[0]?.regionCode || null,
  });
  const used = new Set(),
    changes = [],
    rows = [],
    seen = new Set();
  const originals = new Map(baseline.map((b) => [b.school, b]));
  const reviewIds = new Set();
  for (const review of reviews) {
    const identity = [review.schoolCode, review.level, review.id].join('/');
    if (
      reviewIds.has(identity) ||
      (regions.has(review.regionCode) &&
        !registry.schools.some(
          (s) => s.code === review.schoolCode && s.level === review.level,
        ))
    )
      throw Error('duplicate or unknown campus review ' + identity);
    reviewIds.add(identity);
  }
  for (const school of registry.schools) {
    const key = school.code + '/' + school.level,
      p = regions.get(school.regionCode);
    if (!p) continue;
    seen.add(key);
    if (
      p.data.coordinateReferenceSystem !== 'EPSG:3826' ||
      p.data.axes.join(',') !== 'easting,northing' ||
      p.data.units !== 'm'
    )
      throw Error(key + ' invalid coordinate reference');
    const sources = {
      directory: registry.sources.directories?.find(
        (d) => d.id === school.directorySource,
      ),
      addresses: p.data.sources.addresses,
      villages: p.data.sources.villages,
    };
    const original = originals.get(key);
    if (school.site) {
      const checked = addressSite([school.site.addressKey], p.data);
      addressSite(siteKeys(school.site), p.data);
      for (const field of [
        'x',
        'y',
        'positionKey',
        'villageName',
        'villageCode',
        'neighborhood',
        'registrationKey',
      ])
        if (school.site[field] !== checked[field])
          throw Error(key + ' inconsistent site ' + field);
      if (school.site.registrations) {
        const expected = addressSite(
          school.site.addressKeys,
          p.data,
        ).registrations;
        if (!isDeepStrictEqual(expected, school.site.registrations))
          throw Error(key + ' inconsistent registrations');
      }
    }
    for (const candidate of school.siteStatus.candidates || []) {
      const checked = addressSite([candidate.addressKey], p.data);
      for (const field of [
        'positionKey',
        'registrationKey',
        'villageCode',
        'villageName',
        'neighborhood',
      ])
        if (candidate[field] !== checked[field])
          throw Error(key + ' inconsistent candidate ' + field);
    }
    const matchedKeys = siteKeys(school.site);
    if (
      original &&
      !isDeepStrictEqual(
        matchedKeys,
        original.approvedAddressKeys || original.addressKeys,
      )
    )
      throw Error(key + ' unapproved directory match change');
    school.campuses = ['本校', ...school.branchNames].map((name, index) => {
      const main = index === 0,
        id = main ? 'main' : campusId(name);
      const review = reviews.find(
        (r) =>
          r.schoolCode === school.code &&
          r.level === school.level &&
          r.id === id,
      );
      let site = main ? school.site : null,
        siteStatus = main
          ? school.siteStatus
          : { status: 'unmatched', label: '校址未對應' };
      let address = main ? school.address : null,
        reason = siteStatus.reason || (main ? '' : '分校缺少獨立定位證據');
      let reviewStatus = site
        ? 'address'
        : main && !siteStatus.candidates?.length
          ? 'unmatched'
          : 'pending';
      let evidence = [];
      if (review) {
        const keys = review.expected?.addressKeys;
        if (
          !Array.isArray(keys) ||
          ![sources.directory, sources.addresses, sources.villages].every((s) =>
            /^[a-f0-9]{64}$/.test(s?.sha256),
          ) ||
          !isDeepStrictEqual(
            expectedFor(school, sources, keys, main ? matchedKeys : []),
            review.expected,
          ) ||
          !['verified', 'pending', 'unmatched'].includes(review.reviewStatus) ||
          !review.reason?.trim() ||
          review.regionCode !== school.regionCode ||
          review.name !== name ||
          !Array.isArray(review.evidence) ||
          !review.evidence.length ||
          !review.evidence.every(validEvidence) ||
          (review.reviewStatus === 'verified' && !keys.length) ||
          (review.reviewStatus === 'unmatched' && keys.length)
        )
          throw Error(key + '/' + id + ' stale or invalid campus evidence');
        if (
          review.reviewStatus !== 'verified' &&
          keys.length &&
          !isDeepStrictEqual([...keys].sort(), main ? matchedKeys : [])
        )
          throw Error(key + '/' + id + ' unapproved pending location change');
        site = addressSite(keys, p.data);
        if (site) verifyCampusAddress(review, site, school, p.data);
        if (
          !isDeepStrictEqual(
            siteKeys(site),
            siteKeys(main ? school.site : null),
          )
        ) {
          siteStatus = site
            ? { status: 'resolved', label: '校址已對應' }
            : {
                ...siteStatus,
                status: 'unmatched',
                label: '校址未對應',
                reason: review.reason,
              };
        }
        address = review.address;
        reason = review.reason;
        evidence = review.evidence;
        reviewStatus = review.reviewStatus;
        used.add(review);
      }
      let containing = containingVillages(site, boundaries);
      if (
        site &&
        !containing.some((v) => v.code === site.villageCode) &&
        !review
      ) {
        reviewStatus = 'pending';
        reason = '點位在登記村里界外，位置待確認';
      }
      const doorplate = site;
      const located = matchExtents &&
        locateByExtent(doorplate, matchExtents(school, main ? '' : name), extents.snapshot.sources.files);
      if (located?.site) {
        site = located.site;
        containing = containingVillages(site, boundaries);
        siteStatus = { status: 'resolved', label: '校址已對應' };
        reviewStatus = 'extent';
        reason = doorplate ? '門牌點位離校園太遠，改用校園範圍位置' : '';
      } else if (located && reviewStatus === 'pending') {
        // The registered village boundary differs, but the point is at this school's own campus.
        reviewStatus = 'address';
        reason = '';
      }
      if (main) {
        school.site = site;
        school.siteStatus = siteStatus;
      }
      const campus = {
        id,
        name,
        address,
        site,
        siteStatus,
        pointType: located?.site ? 'extent' : site ? 'address' : null,
        reviewStatus,
        reason,
        ...(located ? { extent: located.extent } : {}),
        sources: located ? { ...sources, extents: located.source } : sources,
        evidence,
        containingVillages: containing,
      };
      rows.push({
        schoolCode: school.code,
        level: school.level,
        regionCode: school.regionCode,
        registrationDistances: registrationDistances(
          site,
          containing,
          boundaries,
        ),
        announced: school.completeness.status !== 'uncollected',
        ...campus,
        expected: expectedFor(
          school,
          sources,
          siteKeys(doorplate),
          main ? matchedKeys : [],
        ),
      });
      if (main) {
        const before = original?.addressKeys,
          after = siteKeys(doorplate);
        if (
          original &&
          !review &&
          !isDeepStrictEqual(after, original.approvedAddressKeys || before)
        )
          throw Error(key + ' unapproved school location change');
        if (!original || located?.site || !isDeepStrictEqual(before, after))
          changes.push({
            school: key,
            type: !original
              ? 'added'
              : located?.site
                ? before.length ? 'moved' : 'located'
              : !after.length
                ? 'lost'
                : !before.length
                  ? 'located'
                  : before[0].split('~')[0] === after[0].split('~')[0]
                    ? 'registration-change'
                    : 'moved',
            before: before ?? null,
            after,
            reason: (located?.site && (reason || '以校園範圍定位')) || review?.reason || original?.reason || '新增校級',
          });
      }
      return campus;
    });
  }
  collectAddressRows(packages, rows);
  for (const b of baseline)
    if (regions.has(b.regionCode) && !seen.has(b.school))
      throw Error(b.school + ' missing baseline school');
  for (const review of reviews)
    if (
      !used.has(review) &&
      (seen.has(review.schoolCode + '/' + review.level) ||
        regions.has(review.regionCode))
    )
      throw Error(
        'unused campus review ' + review.schoolCode + '/' + review.id,
      );
  return {
    formatVersion: 1,
    coordinateReferenceSystem: 'EPSG:3826',
    rows,
    changes,
    boundaryScope: [...regions.keys()].sort(),
    counts: {
      announced: rows.filter((r) => r.id === 'main' && r.announced).length,
      directoryOnly: rows.filter((r) => r.id === 'main' && !r.announced).length,
      branches: rows.filter((r) => r.id !== 'main').length,
    },
    pending: rows
      .filter(
        (r) => r.reviewStatus === 'pending' || r.reviewStatus === 'unmatched',
      )
      .map((r) => [r.schoolCode, r.level, r.id]),
  };
}
module.exports = { applyCampusReviews, campusId, siteKeys };
