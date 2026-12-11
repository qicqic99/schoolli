const { loadInput } = require('./input.cjs');
const { validateFields, validateGeometry } = require('./validate.cjs');
const { compute } = require('./compute.cjs');
/** Read and validate a pinned input before computing geometry; never publishes files. */
async function prepareRegion(inputPath, { allowSynthetic = false } = {}) {
  const input = require('./source-exceptions.cjs').applySourceExceptions(loadInput(inputPath));
  validateFields(input, { allowSynthetic });
  await validateGeometry(input.villages);
  return { input, computed: compute(input) };
}
module.exports = { prepareRegion };
