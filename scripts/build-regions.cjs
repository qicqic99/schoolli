const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { regionCatalog } = require('./region-builder/catalog.cjs');
const { runBuild } = require('./build-region.cjs');
const root = path.resolve(__dirname, '..');

async function main() {
  const { regions } = regionCatalog(path.join(root, 'data'));
  const reports = [];
  for (const { code, inputPath, rulesPath } of regions) {
    const outputPath = path.join(root, 'dist/regions', code + '.json');
    const reportPath = path.join(root, '.build/region-reports', code + '.json');
    const region = await runBuild({ inputPath, outputPath, reportPath, rulesPath });
    const bytes = fs.readFileSync(outputPath);
    reports.push({ regionCode: code, records: region.stats.records, bytes: bytes.length,
      gzipBytes: zlib.gzipSync(bytes, { level: 9 }).length, report: `.build/region-reports/${code}.json` });
  }
  process.stdout.write(JSON.stringify({ regions: reports }, null, 2) + '\n');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
