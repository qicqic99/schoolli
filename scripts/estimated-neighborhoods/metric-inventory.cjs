const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { validateGroup } = require('./geometry.cjs');
const { compareText } = require('./canonical.cjs');
const root = path.resolve(__dirname, '../..');

function key(village, neighborhood) { return JSON.stringify([village, neighborhood]); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort(compareText).map(name => [name, stableValue(value[name])]));
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('米制盤點含非有限數值');
  return value;
}
function stableBytes(value) { return Buffer.from(JSON.stringify(stableValue(value)) + '\n', 'utf8'); }

function runMetricWorker(envelope) {
  const python = process.env.DOULIU_GEOJSON_PYTHON || path.join(root, '.build/geojson-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const result = spawnSync(python, [path.join(__dirname, 'geos-worker.py')], { input: JSON.stringify(envelope), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, env: { ...process.env, PROJ_NETWORK: 'OFF' } });
  if (result.error) throw new Error(`無法啟動鎖版 GEOS Python：${result.error.message}；請依 README 建立 .build/geojson-venv，或設定 DOULIU_GEOJSON_PYTHON`);
  if (result.status !== 0) throw new Error(`GEOS 米制盤點失敗: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout);
}

/** Validate existing source contracts, then run one locked offline GEOS batch. No files are written. */
function buildMetricInventory(cityData, selection, sources) {
  if (!cityData || !Array.isArray(cityData.groups)) throw new Error('city-data 必須包含 groups');
  const groups = selection === null ? cityData.groups : cityData.groups.filter(group => group.name === selection.village);
  if (!groups.length) throw new Error(`未知里名: ${selection?.village}`);
  const expected = new Set();
  for (const group of groups) {
    if (!Array.isArray(group.neis) || !group.neis.length) throw new Error(`${group.name}: 必須包含登記鄰清單`);
    validateGroup(group, selection === null ? group.neis[0] : selection.neighborhood);
    for (const neighborhood of selection === null ? group.neis : [selection.neighborhood]) expected.add(key(group.name, neighborhood));
  }
  const inventory = runMetricWorker({ city_data: cityData, selection, sources });
  for (const name of ['raw', 'normalized', 'differences']) {
    const entries = inventory[name]?.entries;
    if (!Array.isArray(entries) || entries.length !== expected.size) throw new Error(`${name}: 米制盤點登記鍵數不符`);
    const seen = new Set();
    for (const entry of entries) {
      const entryKey = key(entry.village, entry.neighborhood);
      if (!expected.has(entryKey) || seen.has(entryKey)) throw new Error(`${name}: 米制盤點鍵遺漏或重複 ${entryKey}`);
      seen.add(entryKey);
    }
  }
  inventory.entries = new Map(inventory.normalized.entries.map(entry => [key(entry.village, entry.neighborhood), { polygons: entry.polygons, seedCount: entry.seed_count, cellStats: entry.cell_stats }]));
  inventory.villages = new Map(inventory.quality.map(village => [village.village, village]));
  return inventory;
}

function writeImmutable(filename, bytes) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = path.join(path.dirname(filename), `.${path.basename(filename)}.${crypto.randomUUID()}.tmp`);
  try {
    const descriptor = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    if (!fs.readFileSync(temporary).equals(bytes)) throw new Error('米制附檔寫入後驗證不符');
    try { fs.linkSync(temporary, filename); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!fs.readFileSync(filename).equals(bytes)) throw new Error(`不可變米制附檔內容衝突: ${path.basename(filename)}`);
    }
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

/** Derive deterministic evidence bytes and their content-addressed references without I/O. */
function describeMetricArtifacts(inventory) {
  const payloads = [
    { kind: 'raw_metric', filename: 'raw-metric.json', bytes: stableBytes(inventory.raw) },
    { kind: 'normalized_metric', filename: 'normalized-metric.json', bytes: stableBytes(inventory.normalized) },
    { kind: 'normalization_differences', filename: 'normalization-differences.json', bytes: stableBytes(inventory.differences) },
  ];
  const generation = sha256(Buffer.from(payloads.map(payload => `${payload.kind}:${sha256(payload.bytes)}`).join('\n')));
  const relative = path.posix.join('douliu-estimated-neighborhood-artifacts', generation);
  const artifacts = payloads.map(payload => ({ kind: payload.kind, path: path.posix.join(relative, payload.filename), sha256: sha256(payload.bytes), bytes: payload.bytes.length }));
  return { references: { generation_id: generation, artifacts }, payloads };
}

/** Write content-addressed immutable evidence before publishing the GeoJSON commit point. */
function writeMetricArtifacts(outputPath, inventory) {
  const { references, payloads } = describeMetricArtifacts(inventory);
  const { artifacts } = references;
  for (const [index, payload] of payloads.entries()) writeImmutable(path.join(path.dirname(outputPath), artifacts[index].path), payload.bytes);
  return references;
}
module.exports = { buildMetricInventory, writeMetricArtifacts, describeMetricArtifacts, runMetricWorker };
