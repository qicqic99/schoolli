const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const zlib = require('node:zlib');
const { parseArgs } = require('node:util');
const { runBuild: buildRegion } = require('./build-region.cjs');
const { runBuild: buildIndexes } = require('./build-site-indexes.cjs');
const { regionCatalog } = require('./region-builder/catalog.cjs');
const { buildSiteFonts } = require('./site-fonts.cjs');
const { writeSiteNotices } = require('./site-notices.cjs');
const root = path.resolve(__dirname, '..');
const BUILD_HEAP_MB = 24000;

async function main() {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string', default: 'dist' } } });
  const output = path.resolve(values['output-dir']);
  const catalog = regionCatalog(path.join(root, 'data'));
  // Build in an isolated directory: stale packages from earlier runs never enter coverage.
  fs.mkdirSync(path.join(root, '.build'), { recursive: true });
  const stage = fs.mkdtempSync(path.join(root, '.build/site-'));
  try {
    writeSiteNotices(root, stage);
    const regions = [];
    for (const { code, inputPath, rulesPath } of catalog.regions) {
      const packagePath = path.join(stage, 'regions', `${code}.json`);
      await buildRegion({ inputPath, outputPath: packagePath, rulesPath });
      regions.push({ packagePath, inputPath });
    }
    await buildIndexes({ regions, rulesPaths: catalog.rulesPaths, outputDir: stage });
    fs.cpSync(path.join(root, 'src/site'), path.join(stage, 'site'), { recursive: true });
    const fonts = buildSiteFonts(path.join(stage, 'site'));
    // Share the TGOS API loader and frame markup with the frozen offline file.
    // The HTTP site loads its own viewport synchronization code.
    const frameTemplate = fs.readFileSync(path.join(root, 'src/tgos-frame.html'), 'utf8');
    const inlineScript = /<script>[\s\S]*?<\/script>/g;
    if (frameTemplate.match(inlineScript)?.length !== 1) throw new Error('Expected one inline TGOS frame controller');
    fs.writeFileSync(path.join(stage, 'site/tgos-frame.html'),
      frameTemplate.replace(inlineScript, '<script src="./tgos-frame.js"></script>'));
    fs.renameSync(path.join(stage, 'site/index.html'), path.join(stage, 'index.html'));
    for (const script of ['build-data.cjs', 'render.cjs'])
      execFileSync(process.execPath, [path.join(__dirname, script)], { cwd: root, stdio: 'pipe' });
    fs.copyFileSync(path.join(root, 'dist/Douliu-TGOS-Map.html'), path.join(stage, 'Douliu-TGOS-Map.html'));
    const overviewFiles = ['index.html', 'coverage.json', 'boundaries/counties.json', 'boundaries/regions.json',
      ...fs.readdirSync(path.join(stage, 'site')).filter(name => /\.(js|css)$/.test(name)).sort().map(name => 'site/' + name)];
    const overviewAssets = overviewFiles.map(file => ({ file, gzipBytes: zlib.gzipSync(fs.readFileSync(path.join(stage, file)), { level: 9 }).length }));
    const overviewGzipBytes = overviewAssets.reduce((sum, asset) => sum + asset.gzipBytes, 0);
    if (overviewGzipBytes > 500000) throw new Error(`Overview exceeds 500000 gzip bytes: ${overviewGzipBytes}`);
    fs.mkdirSync(output, { recursive: true });
    fs.cpSync(stage, output, { recursive: true });
    console.log(JSON.stringify({ regions: regions.length, overviewAssets, overviewGzipBytes, fonts }, null, 2));
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
require('./heap.cjs').ensureHeap(BUILD_HEAP_MB);
main().catch(error => { console.error(error.message); process.exitCode = 1; });
