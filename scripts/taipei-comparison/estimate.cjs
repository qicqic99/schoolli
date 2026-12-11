// Experiment adapter: the unchanged ticket 01 validation and computation.
// Writes metric cells and masks only; Taipei never gets a site data package.
const fs = require('node:fs');
const path = require('node:path');
const { prepareRegion } = require('../region-builder/prepare.cjs');

async function estimate(inputPath, outputPath) {
  const { input, computed: result } = await prepareRegion(inputPath);
  const codes = new Map(input.villages.map(v => [v.name, v.code]));
  const groups = result.groups.map(g => ({
    code: codes.get(g.name), name: g.name, polygons: g.polygons,
    neighborhoods: g.neis,
    registrations: g.registrations.map(r => ({
      x: r.x, y: r.y, neighborhood: r.neighborhood, flags: r.flags,
      ...(r.cell ? {cell: r.cell} : {}),
    })),
  }));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify({region: input.config.region, stats: result.stats, groups}) + '\n');
  console.log(JSON.stringify({region: input.config.region, stats: result.stats}));
}
if (require.main === module) {
  const {values} = require('node:util').parseArgs({options: {input: {type:'string'}, output: {type:'string'}}});
  if (!values.input || !values.output) throw new Error('Usage: --input <input.json.gz> --output <metric-cells.json>');
  estimate(values.input, values.output).catch(error => {console.error(error); process.exitCode = 1;});
}
module.exports = {estimate};
