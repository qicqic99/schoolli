const assert = require('node:assert/strict');
const { test } = require('node:test');

test('全市 CLI 離線輸出完整 manifest、六個無種子鄰和原始快照雜湊', () => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douliu-citywide-cli-'));
  try {
    const output = path.join(dir, 'citywide.geojson');
    const rebuilt = spawnSync(process.execPath, ['scripts/build-data.cjs'], { encoding: 'utf8' });
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    const result = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--output', output], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const collection = JSON.parse(fs.readFileSync(output));
    const { metadata, features } = collection;
    assert.deepEqual(metadata.scope, { type: 'citywide' });
    assert.equal(metadata.villages.length, 40);
    assert.equal(metadata.counts.registered_neighborhoods, 835);
    assert.equal(metadata.counts.seeded_neighborhoods, 829);
    assert.equal(metadata.counts.seed_count, 44769);
    assert.equal(metadata.counts.feature_count, features.length);
    assert.deepEqual(metadata.omitted.filter(o => o.reason === 'no_seed').map(o => `${o.village}/${o.neighborhood}`).sort(), [
      '仁愛里/18', '仁愛里/19', '仁愛里/20', '嘉東里/9', '榴北里/9', '虎溪里/26',
    ]);
    const source = JSON.parse(fs.readFileSync('.build/city-data.json'));
    const expectedKeys = source.groups.flatMap(g => g.neis.map(n => `${g.name}/${n}`)).sort();
    const featureKeys = features.map(f => `${f.properties.village}/${f.properties.neighborhood}`);
    const omittedKeys = metadata.omitted.map(o => `${o.village}/${o.neighborhood}`);
    assert.deepEqual([...featureKeys, ...omittedKeys].sort(), expectedKeys);
    assert.equal(new Set([...featureKeys, ...omittedKeys]).size, 835);
    assert.deepEqual(metadata.manifest.map(m => `${m.village}/${m.neighborhood}`).sort(), expectedKeys);
    for (const entry of metadata.manifest) {
      const key = `${entry.village}/${entry.neighborhood}`;
      assert.equal(entry.feature_id !== null, featureKeys.includes(key), key);
      assert.equal(entry.cell_stats.positive_area.length > 0, featureKeys.includes(key), key);
      assert.equal(Object.values(entry.cell_stats).reduce((sum, indices) => sum + indices.length, 0), entry.seed_count, key);
    }
    for (const [sourceName, filename] of [['addresses', 'data/addresses.json'], ['villages', 'data/villages.json'], ['city_data', '.build/city-data.json']]) {
      assert.equal(metadata.sources[sourceName].sha256, crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex'));
    }
    assert.equal(metadata.sources.addresses.version, '115/09/01 分檔 01');
    assert.equal(metadata.sources.villages.version, 'VILLAGE_NLSC_1151126');
    assert.ok(metadata.areas.coverage_area_m2 > 0);
    assert.ok(metadata.areas.uncovered_area_m2 > 0);
    assert.ok(metadata.areas.multiplicity_excess_area_m2 > 0);
    for (const f of features) assert.equal(f.properties.boundary_type, '推估鄰界');
  } finally { fs.rmSync(dir, { recursive: true }); }
});
