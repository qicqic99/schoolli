const fs = require('node:fs');
const path = require('node:path');
const { loadInput } = require('./region-builder/input.cjs');
const {
  validateFields,
  validateGeometry,
} = require('./region-builder/validate.cjs');
const { compute } = require('./region-builder/compute.cjs');
const { packageRegion, serialize } = require('./region-builder/package.cjs');

/** Build a verified normalized snapshot into deterministic region JSON. Writes only after a successful build. */
async function buildAndWrite({
  inputPath,
  outputPath,
  rulesPath,
  reportPath,
  allowSynthetic = false,
}) {
  const input = loadInput(inputPath);
  validateFields(input, { allowSynthetic });
  await validateGeometry(input.villages);
  let region = packageRegion(input, compute(input));
  let rulesReport;
  if (rulesPath) {
    const { loadRules, buildRules } = require('./district-rules/build.cjs');
    const built = buildRules(input, region, loadRules(rulesPath));
    region = built.region;
    rulesReport = built.report;
  }
  const report = buildReport(region, rulesReport);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, serialize(region));
  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, serialize(report));
  }
  return { region, report };
}
function buildReport(region, rules) {
  return {
    formatVersion: 1,
    region: region.region,
    generation: region.generation,
    aliases: region.aliases.map(({ from, to, expectedCount, actualCount }) => ({
      from,
      to,
      expectedCount,
      actualCount,
    })),
    stats: region.stats,
    ...(rules ? { rules } : {}),
  };
}
async function runBuild(options) {
  return (await buildAndWrite(options)).region;
}
async function main() {
  const { values } = require('node:util').parseArgs({
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      rules: { type: 'string' },
      report: { type: 'string' },
    },
  });
  if (!values.input || !values.output)
    throw new Error(
      'Usage: node scripts/build-region.cjs --input <input.json.gz> --output <region.json> [--rules <rules.json>] [--report <report.json>]',
    );
  const { report } = await buildAndWrite({
    inputPath: values.input,
    outputPath: values.output,
    rulesPath: values.rules,
    reportPath: values.report,
  });
  process.stdout.write(serialize(report));
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { runBuild };
