const { loadInput } = require('../region-builder/input.cjs');
const { loadRules, buildRules } = require('./build.cjs');
/** Adapt shared announcement decisions to the legacy map's village-name and school-name API. */
function buildLegacyDistricts(cityData, inputPath, rulesPath) {
  const input = loadInput(inputPath),
    rules = loadRules(rulesPath);
  const villages = Object.fromEntries(
    input.villages.map((v) => [
      v.code,
      {
        ...v,
        neighborhoods: cityData.groups
          .find((g) => g.name === v.name)
          .neis.map((number) => ({ number })),
      },
    ]),
  );
  const { region } = buildRules(
    input,
    { region: input.config.region, villages },
    rules,
  );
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
    Object.entries(region.districts).map(([key, levels]) => {
      const [code, n] = key.split('/');
      return [
        villages[code].name + '/' + n,
        ['primary', 'junior'].map((level) => named(levels[level])),
      ];
    }),
  );
}
module.exports = { buildLegacyDistricts };
