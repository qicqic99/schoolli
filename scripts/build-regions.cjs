const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { runBuild } = require('./build-region.cjs');
const root = path.resolve(__dirname, '..');

async function main() {
  const rules = fs.readdirSync(path.join(root, 'data/district-rules')).sort()
    .map(name => path.join(root, 'data/district-rules', name, 'rules.json'))
    .filter(file => fs.existsSync(file))
    .map(file => ({ file, announcement: JSON.parse(fs.readFileSync(file)).announcement }));
  const reports = [];
  for (const code of fs.readdirSync(path.join(root, 'data/regions')).sort()) {
    const inputPath = path.join(root, 'data/regions', code, 'input.json.gz');
    if (!fs.existsSync(inputPath)) continue;
    const applicable = rules.filter(r => r.announcement.regions.includes(code));
    if (applicable.length !== 1) throw new Error(`${code}: expected exactly one announcement`);
    const outputPath = path.join(root, 'dist/regions', code + '.json');
    const reportPath = path.join(root, '.build/region-reports', code + '.json');
    const region = await runBuild({ inputPath, outputPath, reportPath, rulesPath: applicable[0].file });
    const bytes = fs.readFileSync(outputPath);
    reports.push({ regionCode: code, records: region.stats.records, bytes: bytes.length,
      gzipBytes: zlib.gzipSync(bytes, { level: 9 }).length, report: `.build/region-reports/${code}.json` });
  }
  process.stdout.write(JSON.stringify({ regions: reports }, null, 2) + '\n');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
