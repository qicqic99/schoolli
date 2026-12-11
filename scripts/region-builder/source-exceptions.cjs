const { addressText } = require('./keys.cjs');
const FIELDS = ['countyCode', 'regionCode', 'village', 'neighborhood', 'street',
  'locality', 'lane', 'alley', 'number', 'x', 'y'];
const identity = (row) => JSON.stringify(FIELDS.map((field) => row[field]));

/** Apply reviewed exceptions to a copy. Original snapshots and their source rows remain intact.
 * Source row numbers are evidence only: matching uses all eleven original field strings.
 */
function applySourceExceptions(input) {
  input = omitUnnamedVillages(input);
  const definitions = input.config.sourceExclusions;
  if (definitions === undefined) return input;
  if (!Array.isArray(definitions)) throw new Error('sourceExclusions must be an array');
  const byIdentity = new Map();
  for (const item of definitions) {
    if (item.sourceSha256 !== input.sources.addresses.sha256 ||
        !Number.isSafeInteger(item.sourceRow) || item.sourceRow < 1 ||
        !Number.isSafeInteger(item.expectedCount) || item.expectedCount < 1 ||
        typeof item.reason !== 'string' || !item.reason.trim() ||
        !item.fields || Object.keys(item.fields).length !== FIELDS.length ||
        FIELDS.some((field) => typeof item.fields[field] !== 'string'))
      throw new Error('sourceExclusions: invalid source SHA, trace row, fields, reason or expectedCount');
    const key = identity(item.fields);
    if (byIdentity.has(key)) throw new Error('sourceExclusions: duplicate source identity');
    byIdentity.set(key, { ...item, actualCount: 0, address: addressText(item.fields) });
  }
  const addresses = input.addresses.filter((row) => {
    const excluded = byIdentity.get(identity(row));
    if (!excluded) return true;
    excluded.actualCount++;
    return false;
  });
  for (const record of byIdentity.values())
    if (record.actualCount !== record.expectedCount)
      throw new Error(`sourceExclusions sourceRow ${record.sourceRow}: expected ${record.expectedCount}, actual ${record.actualCount}`);
  if (!byIdentity.size) return input;
  return { ...input, addresses, sourceExclusions: {
    sourceRecords: input.addresses.length,
    collectedRecords: addresses.length,
    excludedRecords: input.addresses.length - addresses.length,
    records: [...byIdentity.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, item]) => item),
  } };
}
function omitUnnamedVillages(input) {
  const definitions = input.config.omittedVillages;
  if (definitions === undefined) return input;
  if (!Array.isArray(definitions)) throw new Error('omittedVillages must be an array');
  const codes = new Set();
  for (const item of definitions) {
    const hits = input.villages.filter((v) => v.code === item.code);
    if (codes.has(item.code) || hits.length !== 1 || hits[0].name !== '' ||
        hits[0].regionCode !== input.config.region.code ||
        hits[0].note !== item.note || item.note !== '未編定村里' ||
        typeof item.reason !== 'string' || !item.reason.trim())
      throw new Error(`omittedVillages ${item.code}: requires one unnamed source shape, matching NOTE and reason`);
    codes.add(item.code);
  }
  return { ...input, villages: input.villages.filter((v) => !codes.has(v.code)) };
}
module.exports = { applySourceExceptions };
