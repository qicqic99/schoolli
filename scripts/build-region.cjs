const fs = require('node:fs');
const path = require('node:path');
const { loadInput } = require('./region-builder/input.cjs');
const { validateFields, validateGeometry } = require('./region-builder/validate.cjs');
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
if (require.main === module) {
  const args = process.argv.slice(2);
  runBuild({ inputPath: args[args.indexOf('--input') + 1], outputPath: args[args.indexOf('--output') + 1] }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { runBuild };
