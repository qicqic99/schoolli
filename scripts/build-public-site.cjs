const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const policy = require('./data-release/policy.json');
const { loadInput, sha256 } = require('./region-builder/input.cjs');
const { runBuild: buildRegion } = require('./build-region.cjs');
const { runBuild: buildIndexes } = require('./build-site-indexes.cjs');
const { writeSiteShell } = require('./site-shell.cjs');
const { writeSiteNotices } = require('./site-notices.cjs');

const root = path.resolve(__dirname, '..');
const buildDirectory = path.join(root, '.build');

function copyPinnedFile(input, staging, name) {
  const target = path.join(staging, name);
  if (fs.existsSync(target)) return fs.readFileSync(target);
  const bytes = fs.readFileSync(path.join(input, name));
  if (sha256(bytes) !== policy.publicHashes[name])
    throw new Error(`公開檔案版本不符：${name}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  return bytes;
}

function assertSeparatePaths(input, output) {
  const contains = (parent, child) => {
    const relative = path.relative(parent, child);
    return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
  };
  const buildRoot = fs.existsSync(buildDirectory)
    ? fs.realpathSync(buildDirectory) : path.join(fs.realpathSync(root), '.build');
  const physicalOutput = fs.existsSync(output)
    ? fs.realpathSync(output) : path.join(buildRoot, path.basename(output));
  const inputs = fs.existsSync(input) ? [input, fs.realpathSync(input)] : [input];
  if (inputs.some(source => [output, physicalOutput].some(target =>
    contains(source, target) || contains(target, source))))
    throw new Error('還原輸入與公開網站輸出目錄不得重疊。請指定其他 --input-dir。');
}

function countyRegions(input, staging, county) {
  const files = new Set(policy.publicFiles[county]);
  const rulesPaths = [...files].filter(name => /^data\/district-rules\/[^/]+\/rules\.json$/.test(name));
  const regions = new Map();
  for (const name of rulesPaths) {
    const rulesPath = path.join(staging, name);
    const rules = JSON.parse(copyPinnedFile(input, staging, name));
    for (const key of ['rowInventory', 'fragmentInventory', 'schoolDirectory']) {
      const relative = path.posix.normalize(path.posix.join(path.posix.dirname(name), rules[key].file));
      if (path.isAbsolute(rules[key].file) || !(files.has(relative) || policy.publicFiles.shared.includes(relative)))
        throw new Error(`公告引用未發行的檔案：${relative}`);
      copyPinnedFile(input, staging, relative);
    }
    if (rules.announcement.countyCode !== county)
      throw new Error(`公告縣市與公開清單不符：${name}`);
    for (const code of rules.announcement.regions) {
      if (!/^\d{8}$/.test(code) || !code.startsWith(county) || regions.has(code))
        throw new Error(`公告行政區不符或重複：${code}`);
      const snapshot = `data/regions/${code}/input.json.gz`;
      if (!files.has(snapshot))
        throw new Error(`公開縣市 ${county} 的公告缺少行政區 ${code} 的基礎快照`);
      regions.set(code, { rulesPath, code, inputPath: path.join(input, snapshot) });
    }
  }
  const regionCount = [...files].filter(file => /^data\/regions\/\d{8}\/input\.json\.gz$/.test(file)).length;
  if (regions.size !== regionCount)
    throw new Error(`公開縣市 ${county} 的學區規則未涵蓋已發行的所有區域`);
  return [...regions.values()];
}

async function main() {
  const { values } = parseArgs({
    options: { 'input-dir': { type: 'string', default: '.data-release/public/download' } },
  });
  const input = path.resolve(values['input-dir']);
  const output = path.join(buildDirectory, 'public-site');
  assertSeparatePaths(input, output);
  const verified = JSON.parse(execFileSync('python3', [
    path.join(__dirname, 'data-release/release.py'), 'verify', '--input-dir', input,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  if (!verified.ruleCounties.length)
    throw new Error('此還原目錄只有基礎資料。請用 npm run data:download 下載附有公開學區公告的縣市分片（例如加上 --county 10017 下載基隆市），再重試。');

  fs.mkdirSync(buildDirectory, { recursive: true });
  const stage = fs.mkdtempSync(path.join(buildDirectory, 'public-site-'));
  try {
    const stagedRules = path.join(stage, 'verified-rules');
    const selected = verified.ruleCounties.flatMap(county => countyRegions(input, stagedRules, county));
    const administrationPath = path.join(input, 'data/administration/input.json.gz');
    const administration = loadInput(administrationPath);
    const schoolDirectory = 'data/school-directory/moe-115/snapshot.json';
    const schoolDirectorySha256 = sha256(copyPinnedFile(input, stagedRules, schoolDirectory));
    const schoolDirectoryPath = path.join(stagedRules, schoolDirectory);
    const knownCounties = new Set(selected.map(region => region.code.slice(0, 5)));
    const recoveredCounties = new Set(verified.counties);
    const notes = {};
    for (const county of administration.counties) {
      if (knownCounties.has(county.code)) continue;
      const files = policy.publicFiles[county.code];
      notes[county.code] = [recoveredCounties.has(county.code)
        ? '已下載基礎資料，公告學區規則未發行'
        : files?.some(file => file.endsWith('/rules.json'))
          ? '本次未下載此縣市的公開公告'
          : files ? '公開包僅提供基礎資料' : '本版未發行此縣市資料'];
    }
    const names = administration.counties.filter(county => knownCounties.has(county.code)).map(county => county.name);
    const regions = [];
    for (const { code, inputPath, rulesPath } of selected) {
      console.log(`建置公開學區：${code}`);
      const packagePath = path.join(stage, 'regions', `${code}.json`);
      await buildRegion({ inputPath, outputPath: packagePath, rulesPath });
      regions.push({ packagePath, inputPath });
    }
    const countyNotesPath = path.join(stage, 'county-notes.json');
    fs.writeFileSync(countyNotesPath, JSON.stringify(notes));
    await buildIndexes({
      regions, rulesPaths: [...new Set(selected.map(region => region.rulesPath))], outputDir: stage,
      administrationPath, countyNotesPath, schoolDirectoryPath,
      schoolDirectorySha256,
      campusReviews: [], campusBaseline: [], reviewedAddresses: [], measureNationalBudget: false,
    });
    fs.unlinkSync(countyNotesPath);
    fs.rmSync(stagedRules, { recursive: true });
    writeSiteShell(root, stage, { offline: true });
    writeSiteNotices(root, stage);
    const index = path.join(stage, 'index.html');
    const coverage = `公開學區查詢｜本次可查 ${names.join('、')}共 ${selected.length} 區，其他地區的收錄狀態請見總覽。`;
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8')
      .replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-offline-map>')
      .replace(/<title>.*?<\/title>/, '<title>學區里 SchoolLi｜公開學區查詢</title>')
      .replace('<main id="app">', `<p role="note" style="padding: 0.5rem 1rem">${coverage}</p>\n<main id="app">`));
    fs.rmSync(output, { recursive: true, force: true });
    fs.renameSync(stage, output);
    console.log(path.relative(root, output));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

require('./heap.cjs').ensureHeap(12000);
main().catch(error => { console.error(error.message); process.exitCode = 1; });
