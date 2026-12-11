const fs = require('node:fs');
const path = require('node:path');
const { loadInput } = require('./region-builder/input.cjs');
const { compute } = require('./region-builder/compute.cjs');

// Compatibility adapter for the single-file map and the existing export/experiment contracts.
// The pinned gzip is verified before use; the shared computation has no region-specific rules.
const input = loadInput(
  path.join(__dirname, '../data/regions/10009010/input.json.gz'),
);
const { cityData } = compute(input, { order: 'legacy' });
const canonicalEdges = new Map(
  compute(input).cityData.groups.map((group) => [group.name, group.edges]),
);
// Preserve legacy row, cell and label bytes; only edge geometry adopts canonical ownership.
for (const group of cityData.groups)
  group.edges = canonicalEdges.get(group.name);
fs.mkdirSync('.build', { recursive: true });
fs.writeFileSync('.build/city-data.json', JSON.stringify(cityData));
console.log(cityData.stats);
