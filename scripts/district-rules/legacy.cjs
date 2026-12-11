const { loadInput } = require('../region-builder/input.cjs');
const { loadRules } = require('./build.cjs');
const { buildDistricts } = require('./decisions.cjs');
/** Adapt shared announcement decisions to the legacy map's village-name and school-name API. */
function buildLegacyDistricts(inputPath, rulesPath) {
  const input = loadInput(inputPath),
    rules = loadRules(rulesPath);
  const { districts } = buildDistricts(input, rules);
  const villageNames = new Map(input.villages.map((village) => [village.code, village.name]));
  const names = new Map(rules.directory.map((s) => [s.code, s.shortName]));
  function named(result) {
    return {
      ...result,
      schools: result.schools.map((code) => names.get(code)),
      ...(result.branches
        ? {
            branches: result.branches.map((b) => ({
              ...b,
              result: named(b.result),
            })),
          }
        : {}),
    };
  }
  return Object.fromEntries(
    Object.entries(districts).map(([key, levels]) => {
      const [code, n] = key.split('/');
      return [
        villageNames.get(code) + '/' + n,
        ['primary', 'junior'].map((level) => named(levels[level])),
      ];
    }),
  );
}
module.exports = { buildLegacyDistricts };
