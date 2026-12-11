const fs = require('node:fs');
const path = require('node:path');
const { sha256 } = require('../region-builder/input.cjs');
const { serialize } = require('../region-builder/package.cjs');
const { compareIds } = require('./results.cjs');
const { buildDistricts } = require('./decisions.cjs');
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
/** Add validated announcement decisions to a geometry package and hash its generation. */
function buildRules(input, region, rules) {
  const { districts, addressDistricts, unmappedLocalities, local, report, gaps } = buildDistricts(input, rules);
  const { generation, announcementGaps, ...content } = region;
  const result = {
    ...content,
    districts,
    ...(gaps.length ? { announcementGaps: gaps } : {}),
    ...(Object.keys(addressDistricts).length ? { addressDistricts } : {}),
    unmappedLocalities,
    rules: [
      {
        announcementId: rules.announcement.id,
        sourceSha256: rules.announcement.sha256,
        statementsSha256: sha256(
          serialize([...local].sort(compareIds)),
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
