const fs = require('node:fs');
const path = require('node:path');
const { loadInput } = require('./region-builder/input.cjs');
const { compute } = require('./region-builder/compute.cjs');

// Compatibility adapter for the single-file map and the existing export/experiment contracts.
// The pinned gzip is verified before use; the shared computation has no region-specific rules.
const input = loadInput(
  path.join(__dirname, '../data/regions/10009010/input.json.gz'),
);
const { cityData } = compute(input);
fs.mkdirSync('.build', { recursive: true });
fs.writeFileSync('.build/city-data.json', JSON.stringify(cityData));
console.log(cityData.stats);
