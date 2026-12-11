const { neighborhoodSet } = require('./neighborhood-set.cjs');

function localAnnouncementGaps(rules, regionCode) {
  const definitions = rules.announcementGaps ?? [];
  if (!Array.isArray(definitions)) throw new Error('announcementGaps must be an array');
  const ids = new Set();
  for (const gap of definitions) {
    if (!gap.id || ids.has(gap.id) || !['primary', 'junior'].includes(gap.level) ||
        !Number.isSafeInteger(gap.expectedRecords) || gap.expectedRecords < 1 ||
        !Array.isArray(gap.pages) || !gap.pages.length ||
        gap.pages.some((p) => !Number.isSafeInteger(p) || p < 1 || (rules.announcement.pages && p > rules.announcement.pages)) ||
        typeof gap.reason !== 'string' || !gap.reason.trim() ||
        !['village', 'neighborhoods'].includes(gap.scope?.kind) ||
        !rules.villageNames.some((v) => v.villageCode === gap.scope.villageCode && v.regionCode === gap.scope.regionCode))
      throw new Error(`announcementGap ${gap.id}: invalid declaration`);
    ids.add(gap.id);
    neighborhoodSet(gap.scope.neighborhoods, gap.scope.exclude);
  }
  return definitions.filter((gap) => gap.scope.regionCode === regionCode)
    .sort((a, b) => a.id.localeCompare(b.id)).map((gap) => ({ ...gap, actualRecords: 0, units: [] }));
}
module.exports = { localAnnouncementGaps };
