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
    assert.equal(metadata.normalization_policy.id, 'metric-grid-1e-6-v1');
    assert.equal(metadata.normalization_policy.grid_size_m, 0.000001);
    assert.match(metadata.metric_artifacts.generation_id, /^[a-f0-9]{64}$/);
    assert.equal(metadata.metric_artifacts.artifacts.length, 3);
    const evidence = new Map();
    for (const artifact of metadata.metric_artifacts.artifacts) {
      assert.equal(path.isAbsolute(artifact.path), false);
      const bytes = fs.readFileSync(path.resolve(path.dirname(output), artifact.path));
      assert.equal(bytes.length, artifact.bytes);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), artifact.sha256);
      evidence.set(artifact.kind, JSON.parse(bytes));
    }
    const raw = evidence.get('raw_metric'), normalized = evidence.get('normalized_metric'), differences = evidence.get('normalization_differences');
    assert.equal(raw.type, 'MetricNeighborhoodCollection');
    assert.equal(normalized.coordinate_reference_system, 'EPSG:3826');
    assert.equal(raw.entries.length, 835);
    assert.equal(normalized.entries.length, 835);
    assert.equal(differences.entries.length, 835);
    assert.deepEqual(raw.sources, metadata.sources);
    assert.deepEqual(differences.summary, metadata.normalization_differences);
    assert.ok(differences.summary.raw_holes > differences.summary.normalized_holes);
    assert.ok(differences.summary.maximum_sampled_boundary_hausdorff.distance_m > 1);
    assert.ok(differences.entries.some(d => d.hole_delta !== 0));
    assert.ok(differences.entries.some(d => d.component_delta !== 0));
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
    const selectedOutput = path.join(dir, 'selected.geojson');
    const selected = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--village', '正心里', '--neighborhood', '1', '--output', selectedOutput], { encoding: 'utf8' });
    assert.equal(selected.status, 0, selected.stderr);
    const selectedCollection = JSON.parse(fs.readFileSync(selectedOutput));
    assert.deepEqual(selectedCollection.features[0], features.find(f => f.properties.village === '正心里' && f.properties.neighborhood === 1), 'selected and citywide CLI must export identical normalized geometry for the same key');
    const selectedNormalizedReference = selectedCollection.metadata.metric_artifacts.artifacts.find(a => a.kind === 'normalized_metric');
    const selectedNormalized = JSON.parse(fs.readFileSync(path.resolve(dir, selectedNormalizedReference.path)));
    assert.deepEqual(selectedNormalized.entries[0], normalized.entries.find(e => e.village === '正心里' && e.neighborhood === 1));
    const first = fs.readFileSync(output);
    const repeated = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--output', output], { encoding: 'utf8' });
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.deepEqual(fs.readFileSync(output), first, 'same snapshots, tools and configuration must reproduce main bytes and artifact references');
    const cityBytes = fs.readFileSync('.build/city-data.json');
    try {
      const invalid = JSON.parse(cityBytes);
      invalid.groups[0].cells[0][0] = -1;
      fs.writeFileSync('.build/city-data.json', JSON.stringify(invalid));
      const failed = spawnSync(process.execPath, ['scripts/export-neighborhoods.cjs', '--output', output], { encoding: 'utf8' });
      assert.notEqual(failed.status, 0);
      assert.deepEqual(fs.readFileSync(output), first);
      for (const artifact of metadata.metric_artifacts.artifacts) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.resolve(path.dirname(output), artifact.path))).digest('hex'), artifact.sha256);
    } finally { fs.writeFileSync('.build/city-data.json', cityBytes); }
  } finally { fs.rmSync(dir, { recursive: true }); }
});
