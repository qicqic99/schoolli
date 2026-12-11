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
async function runBuild({ inputPath, outputPath, allowSynthetic = false }) {
  const input = loadInput(inputPath);
  validateFields(input, { allowSynthetic });
  await validateGeometry(input.villages);
  const region = packageRegion(input, compute(input));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, serialize(region));
  return region;
}
async function main() {
  const { values } = require('node:util').parseArgs({
    options: { input: { type: 'string' }, output: { type: 'string' } },
  });
  if (!values.input || !values.output)
    throw new Error(
      'Usage: node scripts/build-region.cjs --input <input.json.gz> --output <region.json>',
    );
  const region = await runBuild({
    inputPath: values.input,
    outputPath: values.output,
  });
  process.stdout.write(
    serialize({
      formatVersion: 1,
      region: region.region,
      generation: region.generation,
      aliases: region.aliases.map(
        ({ from, to, expectedCount, actualCount }) => ({
          from,
          to,
          expectedCount,
          actualCount,
        }),
      ),
      stats: region.stats,
    }),
  );
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { runBuild };
