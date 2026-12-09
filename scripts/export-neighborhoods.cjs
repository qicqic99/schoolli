const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildFeatureCollection } = require('./estimated-neighborhoods/collection.cjs');
const root = path.resolve(__dirname, '..');
const officialOutput = path.join(root, 'dist/douliu-estimated-neighborhoods.geojson');

function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function readSources(cityBytes) {
  return {
    addresses: { name: '雲林縣門牌座標資料', version: '115/09/01 分檔 01', snapshot: 'data/addresses.json', sha256: hash(fs.readFileSync(path.join(root, 'data/addresses.json'))) },
    villages: { name: '國土測繪中心村里界圖（TWD97 經緯度）', version: 'VILLAGE_NLSC_1151126', snapshot: 'data/villages.json', sha256: hash(fs.readFileSync(path.join(root, 'data/villages.json'))) },
    city_data: { sha256: hash(cityBytes) },
  };
}
/** Write one collection. The publication layer is separate so final byte validation and atomic replacement can be added independently. */
function writeCollection(outputPath, collection) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(collection) + '\n', 'utf8');
}
/** Offline selected or citywide export; throws before writing on invalid source or geometry. */
function runExport({ selection = null, outputPath } = {}) {
  if (selection !== null && (typeof selection.village !== 'string' || !Number.isSafeInteger(selection.neighborhood) || selection.neighborhood <= 0)) throw new Error('必須指定正式里名與正整數鄰號：--village 文化里 --neighborhood 1');
  const output = path.resolve(outputPath || (selection === null ? officialOutput : path.join(root, 'dist', `douliu-estimated-neighborhood-${selection.village}-${selection.neighborhood}.geojson`)));
  const existingTarget = fs.existsSync(output) ? fs.realpathSync(output) : output;
  const resolvedParentTarget = fs.existsSync(path.dirname(output)) ? path.join(fs.realpathSync(path.dirname(output)), path.basename(output)) : output;
  const officialTarget = fs.existsSync(officialOutput) ? fs.realpathSync(officialOutput) : officialOutput;
  const sameInode = fs.existsSync(output) && fs.existsSync(officialOutput) && fs.statSync(output).dev === fs.statSync(officialOutput).dev && fs.statSync(output).ino === fs.statSync(officialOutput).ino;
  if (selection !== null && (output === officialOutput || existingTarget === officialTarget || resolvedParentTarget === officialTarget || sameInode)) throw new Error('單里鄰匯出不得覆寫全市正式成品 dist/douliu-estimated-neighborhoods.geojson');
  const bytes = fs.readFileSync(path.join(root, '.build/city-data.json'));
  const cityData = JSON.parse(bytes);
  const collection = buildFeatureCollection(cityData, selection, readSources(bytes));
  writeCollection(output, collection, { cityData });
  return { collection, outputPath: output };
}
function main(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--village', '--neighborhood', '--output'].includes(args[i]) || args[i + 1] === undefined) throw new Error(`未知或缺值參數: ${args[i]}`);
    if (Object.hasOwn(options, args[i])) throw new Error(`重複參數: ${args[i]}`);
    options[args[i]] = args[i + 1];
  }
  const hasSelection = Object.hasOwn(options, '--village') || Object.hasOwn(options, '--neighborhood');
  const result = runExport({ selection: hasSelection ? { village: options['--village'], neighborhood: Number(options['--neighborhood']) } : null, outputPath: options['--output'] });
  if (result.collection.metadata.scope.type === 'citywide') {
    const counts = result.collection.metadata.counts;
    console.log(`已匯出全市 ${counts.feature_count} 筆推估鄰界，${counts.omitted_neighborhoods} 筆省略原因：${result.outputPath}`);
    return;
  }
  const omitted = result.collection.metadata.omitted[0];
  console.log(omitted ? `${omitted.village} 鄰 ${omitted.neighborhood}: ${omitted.reason}（無正面積結果）；已記錄於 ${result.outputPath}` : `已匯出 ${result.collection.features[0].id}: ${result.outputPath}`);
}
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`鄰界匯出失敗: ${error.message}`); process.exitCode = 1; }
}
module.exports = { runExport, writeCollection };
