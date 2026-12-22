const { test } = require('node:test');
const assert = require('node:assert/strict');
const needsData = require('./needs-data.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const baseline = require('./fixtures/douliu-legacy-build.json');
const edgeBaseline = require('./fixtures/douliu-canonical-edges.json');
const formalBaseline = require('./fixtures/douliu-region-package.json');
const {
  edgeHash,
  compareEdges,
} = require('./region-builder/edge-evidence.cjs');
const { legacyView } = require('./region-builder/legacy-view.cjs');
const { sha256 } = require('../scripts/region-builder/input.cjs');

function expectedVillages({ normalizeCells = false } = {}) {
  return Object.fromEntries(
    Object.entries(baseline.villages).map(([name, village]) => [
      name,
      {
        ...village,
        edges: edgeBaseline.legacyEdges[name],
        cells: normalizeCells
          ? edgeBaseline.normalizedLegacyCells[name]
          : village.cells,
      },
    ]),
  );
}

test('the legacy Douliu build changes only the approved canonical edges from its frozen baseline', needsData, () => {
  const result = spawnSync(process.execPath, ['scripts/build-data.cjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const city = JSON.parse(fs.readFileSync('.build/city-data.json'));
  assert.deepEqual(city.stats, baseline.stats);
  assert.deepEqual(legacyView(city), expectedVillages());
  for (const group of city.groups) delete group.edges;
  assert.equal(
    sha256(JSON.stringify(city)),
    edgeBaseline.legacyCityWithoutEdgesSha256,
  );
});

test('the public region CLI builds the Douliu normalized snapshot offline', needsData, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-build-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        'scripts/build-region.cjs',
        '--input',
        'data/regions/10009010/input.json.gz',
        '--output',
        path.join(dir, 'region.json'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    const region = JSON.parse(fs.readFileSync(path.join(dir, 'region.json')));
    assert.equal(region.region.code, '10009010');
    assert.equal(region.formatVersion, 2);
    assert.equal(region.buildVersion, 'region-builder-v2');
    assert.equal(region.districts, null);
    assert.equal(region.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(region.neighborhoodSource, 'estimated');
    assert.equal(region.stats.records, 56579);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report, {
      formatVersion: 1,
      region: region.region,
      generation: region.generation,
      aliases: [
        { from: '崙?里', to: '崙峯里', expectedCount: 1, actualCount: 1 },
      ],
      stats: region.stats,
    });
    const repeat = spawnSync(
      process.execPath,
      [
        'scripts/build-region.cjs',
        '--input',
        'data/regions/10009010/input.json.gz',
        '--output',
        path.join(dir, 'other', 'region.json'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(repeat.status, 0, repeat.stderr);
    assert.equal(repeat.stdout, result.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('the decoded Douliu package equals every legacy geometry, registration, link, cell and statistic', needsData, async () => {
  const { runBuild } = require('../scripts/build-region.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-equivalence-'));
  try {
    await runBuild({
      inputPath: 'data/regions/10009010/input.json.gz',
      outputPath: path.join(dir, 'region.json'),
    });
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'region.json')));
    const positions = r.positions;
    r.registrations = {};
    r.addresses = {};
    const coordinates = {};
    for (const [positionKey, p] of Object.entries(positions)) {
      coordinates[positionKey] = positionKey.split('_').map(Number);
      for (const [key, s] of Object.entries(p.registrations)) {
        const [, village, neighborhood] = key.split('~');
        r.registrations[key] = {
          ...s,
          position: positionKey,
          village,
          neighborhood: Number(neighborhood),
        };
        for (const [addressKey, recordCount] of Object.entries(s.addresses))
          r.addresses[addressKey] = {
            registration: key,
            text: addressKey.slice(key.length + 1),
            recordCount,
          };
      }
    }
    const byRegistration = new Map();
    for (const a of Object.values(r.addresses)) {
      if (!byRegistration.has(a.registration))
        byRegistration.set(a.registration, []);
      byRegistration
        .get(a.registration)
        .push(...Array(a.recordCount).fill(a.text));
    }
    const groups = Object.values(r.villages).map((v) => {
      const keys = Object.keys(r.registrations).filter(
        (k) => r.registrations[k].village === v.code,
      );
      const index = new Map(keys.map((k, i) => [k, i]));
      const sites = keys.map((k) => {
        const s = r.registrations[k];
        const addresses = byRegistration.get(k);
        return [
          ...coordinates[s.position],
          s.neighborhood,
          s.flags,
          addresses,
          s.nearest === null ? null : index.get(s.nearest),
        ];
      });
      return {
        name: v.name,
        ring: v.geometry.coordinates[0],
        sites,
        cells: keys
          .filter((k) => r.registrations[k].cell)
          .map((k) => [index.get(k), r.registrations[k].cell]),
        edges: keys.flatMap((a) =>
          (r.registrations[a].edges ?? []).map(([b, ...edge]) => [
            r.registrations[a].neighborhood,
            r.registrations[b].neighborhood,
            ...edge,
          ]),
        ),
        labels: Object.fromEntries(
          Object.entries(v.labels).map(([n, key]) => [n, coordinates[key]]),
        ),
        neis: v.neighborhoods.map((n) => n.number),
        box: v.box,
      };
    });
    assert.deepEqual(
      legacyView({ groups }, { normalizeCells: true }),
      expectedVillages({ normalizeCells: true }),
    );
    assert.equal(edgeHash(r), edgeBaseline.packageEdgesSha256);
    assert.deepEqual(
      Object.fromEntries(
        Object.keys(baseline.stats).map((k) => [k, r.stats[k]]),
      ),
      baseline.stats,
    );
    assert.equal(Object.keys(r.positions).length, 45797);
    assert.equal(Object.keys(r.registrations).length, 45850);
    assert.equal(Object.keys(r.addresses).length, 56572);
    assert.equal(
      Object.values(r.addresses).filter((a) => a.recordCount > 1).length,
      7,
    );
    assert.equal(
      r.villages[
        Object.keys(r.villages).find((k) => r.villages[k].name === '文化里')
      ].neighborhoods.reduce((n, x) => n + x.records, 0),
      1269,
    );
    const wenhua = groups.find((group) => group.name === '文化里');
    const wenhuaBaseline = require('./wenhua-baseline.json');
    const normalize = (text) =>
      text
        .normalize('NFKC')
        .replaceAll('G-', '巷')
        .replaceAll('H-', '弄')
        .replaceAll('I-', '號')
        .replace('路ㄧ段', '路一段');
    const expectedRecords = wenhuaBaseline
      .map((row) =>
        JSON.stringify([
          Number(row[3]),
          normalize(row.slice(4, 9).join('')),
          Number(row[9]),
          Number(row[10]),
        ]),
      )
      .sort();
    const records = wenhua.sites
      .flatMap((site) =>
        site[4].map((text) =>
          JSON.stringify([site[2], text, site[0], site[1]]),
        ),
      )
      .sort();
    assert.equal(records.length, 1269);
    assert.deepEqual(records, expectedRecords);
    assert.equal(wenhua.sites.filter((site) => !(site[3] & 1)).length, 982);
    for (const example of baseline.wenhua)
      assert.ok(
        wenhua.sites.some(
          (site) => JSON.stringify(site) === JSON.stringify(example),
        ),
      );
    assert.ok(
      require('node:zlib').gzipSync(
        fs.readFileSync(path.join(dir, 'region.json')),
        { level: 9 },
      ).length <= 1000000000,
    );
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('canonical edges stay pinned and never exceed the approved legacy differences', needsData, async () => {
  const zlib = require('node:zlib');
  const { loadInput } = require('../scripts/region-builder/input.cjs');
  const bytes = fs.readFileSync(
    path.join(__dirname, 'fixtures', edgeBaseline.legacyEdgeReference.file),
  );
  assert.equal(sha256(bytes), edgeBaseline.legacyEdgeReference.sha256);
  const reference = JSON.parse(zlib.gunzipSync(bytes));
  assert.equal(
    reference.sourcePackageSha256,
    edgeBaseline.legacyEdgeReference.sourcePackageSha256,
  );
  const { region } = await buildInput(
    loadInput('data/regions/10009010/input.json.gz'),
  );
  const actual = compareEdges(reference.edges, region),
    limits = edgeBaseline.limits;
  assert.equal(actual.legacyPairs, limits.legacyPairs);
  assert.equal(actual.canonicalPairs, limits.canonicalPairs);
  for (const key of ['changed', 'missing', 'extra', 'maxEndpointDisplacementM'])
    assert.ok(
      actual[key] <= limits[key],
      `${key}: ${actual[key]} exceeds ${limits[key]}`,
    );
  assert.equal(edgeHash(region), edgeBaseline.packageEdgesSha256);
});

const { buildInput } = require('./region-builder/helpers.cjs');
const regionA = require('./fixtures/region-a.json');
test('normalized and retained legacy snapshots contain identical source rows and village boundaries', needsData, () => {
  const { loadInput } = require('../scripts/region-builder/input.cjs');
  const input = loadInput('data/regions/10009010/input.json.gz');
  const fields = [
    'countyCode',
    'regionCode',
    'village',
    'neighborhood',
    'street',
    'locality',
    'lane',
    'alley',
    'number',
    'x',
    'y',
  ];
  const rows = input.addresses.map((row) => fields.map((field) => row[field]));
  assert.deepEqual(rows, JSON.parse(fs.readFileSync('data/addresses.json')));
  const villages = Object.fromEntries(
    input.villages.map((village) => {
      assert.equal(village.geometry.type, 'Polygon');
      return [village.name, village.geometry.coordinates];
    }),
  );
  assert.deepEqual(villages, JSON.parse(fs.readFileSync('data/villages.json')));
});

test('synthetic region A has the worked MultiPolygon area and only the hole and gap points are outside', async () => {
  const { region } = await buildInput(regionA, { allowSynthetic: true });
  const village = region.villages['99000010001'];
  const signedArea = (ring) =>
    ring
      .slice(1)
      .reduce(
        (area, p, i) =>
          area +
          (ring[i][0] - 300000) * (p[1] - 2700000) -
          (p[0] - 300000) * (ring[i][1] - 2700000),
        0,
      ) / 2;
  const area = village.geometry.coordinates.reduce(
    (sum, p) =>
      sum +
      Math.abs(signedArea(p[0])) -
      p.slice(1).reduce((a, r) => a + Math.abs(signedArea(r)), 0),
    0,
  );
  assert.equal(area, 1050000);
  assert.deepEqual(
    region.audit.outside.registrations.map((k) => k.split('~')[0]).sort(),
    ['300500_2700500', '301500_2700500'],
  );
  assert.equal(region.stats.alias, 1);
  assert.equal(region.cellEncoding.clipped, false);
  await assert.rejects(buildInput(regionA), /99000010.*正式建置/);
});

test('region cells use a fixed leftmost vertex start', async () => {
  const { region } = await buildInput(regionA, { allowSynthetic: true });
  const cell =
    region.positions['300100_2700100'].registrations[
      '300100_2700100~99000010001~1'
    ].cell;
  assert.deepEqual(cell.slice(0, 2), [-5000, 0]);
});

test('the public builder rejects invalid normalized fields with source rows and village codes', async (t) => {
  const cases = [
    [
      'format',
      (i) => {
        i.formatVersion = 2;
      },
      /formatVersion.*2/,
    ],
    [
      'TM2 119',
      (i) => {
        i.config.coordinateReferenceSystem = 'EPSG:3825';
      },
      /TM2 119 尚未支援/,
    ],
    [
      'missing CRS',
      (i) => {
        delete i.config.coordinateReferenceSystem;
      },
      /coordinateReferenceSystem/,
    ],
    [
      'unknown CRS',
      (i) => {
        i.config.coordinateReferenceSystem = 'EPSG:4326';
      },
      /EPSG:4326/,
    ],
    [
      'duplicate code',
      (i) => {
        i.villages.push({ ...i.villages[0], name: '其他村' });
      },
      /99000010001.*重複/,
    ],
    [
      'duplicate name',
      (i) => {
        i.villages.push({ ...i.villages[0], code: '99000010002' });
      },
      /村里A.*重複/,
    ],
    [
      'wrong region',
      (i) => {
        i.villages[0].regionCode = '99000020';
      },
      /99000010001.*regionCode/,
    ],
    [
      'unknown village',
      (i) => {
        i.addresses[1].village = '不存在';
        i.addresses[2].village = '不存在';
      },
      /不存在.*2 筆/,
    ],
    [
      'zero neighborhood',
      (i) => {
        i.addresses[1].neighborhood = '0';
      },
      /sourceRow 3.*neighborhood/,
    ],
    [
      'negative neighborhood',
      (i) => {
        i.addresses[1].neighborhood = '-1';
      },
      /sourceRow 3.*neighborhood/,
    ],
    [
      'fractional neighborhood',
      (i) => {
        i.addresses[1].neighborhood = '1.5';
      },
      /sourceRow 3.*neighborhood/,
    ],
    [
      'nonfinite x',
      (i) => {
        i.addresses[1].x = 'Infinity';
      },
      /sourceRow 3.*x/,
    ],
    [
      'missing x',
      (i) => {
        i.addresses[1].x = '';
      },
      /sourceRow 3.*x/,
    ],
    [
      'nonfinite y',
      (i) => {
        i.addresses[1].y = 'NaN';
      },
      /sourceRow 3.*y/,
    ],
    [
      'wrong address region',
      (i) => {
        i.addresses[1].regionCode = '9900002';
      },
      /sourceRow 3.*regionCode/,
    ],
    [
      'alias count',
      (i) => {
        i.config.aliases[0].expectedCount = 2;
      },
      /別名A.*expected 2.*actual 1/,
    ],
  ];
  for (const [name, mutate, error] of cases)
    await t.test(name, async () => {
      const input = structuredClone(regionA);
      mutate(input);
      await assert.rejects(buildInput(input, { allowSynthetic: true }), error);
    });
});

test('the public builder rejects each invalid village geometry and locates its code', async (t) => {
  const cases = [
    [
      'type',
      (g) => {
        g.type = 'LineString';
      },
      /99000010001.*geometry type/,
    ],
    [
      'unclosed',
      (g) => {
        g.coordinates[0][0].pop();
      },
      /99000010001.*未閉合/,
    ],
    [
      'too few points',
      (g) => {
        g.coordinates[0][0] = g.coordinates[0][0].slice(0, 3);
      },
      /99000010001.*少於 4/,
    ],
    [
      'nonfinite',
      (g) => {
        g.coordinates[0][0][0][0] = null;
      },
      /99000010001.*有限/,
    ],
    [
      'self intersection',
      (g) => {
        const r = g.coordinates[0][0];
        g.coordinates[0][0] = [r[0], r[2], r[1], r[3], r[0]];
      },
      /99000010001.*自交/,
    ],
    [
      'hole outside',
      (g) => {
        g.coordinates[0][1] = g.coordinates[1][0];
      },
      /99000010001.*洞在外環外/,
    ],
    [
      'overlapping parts',
      (g) => {
        g.coordinates.push(g.coordinates[0]);
      },
      /99000010001.*部件重疊/,
    ],
  ];
  for (const [name, mutate, error] of cases)
    await t.test(name, async () => {
      const input = structuredClone(regionA);
      mutate(input.villages[0].geometry);
      await assert.rejects(buildInput(input, { allowSynthetic: true }), error);
    });
});

test('lossless position, registration and address keys survive reordered rows, duplicate rows and decimal text normalization', async () => {
  const input = structuredClone(regionA);
  input.addresses.push({
    ...input.addresses[0],
    sourceRow: 6,
    village: '村里A',
    x: '３００１００.000',
    y: '+02700100.000',
  });
  input.addresses.push({
    ...input.addresses[0],
    sourceRow: 7,
    village: '村里A',
    x: '300100.00000000001',
  });
  const first = await buildInput(input, { allowSynthetic: true });
  const normalized = structuredClone(input);
  normalized.addresses[4].x = '300100';
  normalized.addresses[4].y = '2700100';
  assert.deepEqual(
    first.bytes,
    (await buildInput(normalized, { allowSynthetic: true })).bytes,
  );
  const sourceRows = input.addresses.map((row) => row.sourceRow).reverse();
  input.addresses.forEach((row, index) => {
    row.sourceRow = sourceRows[index];
  });
  input.addresses.reverse();
  input.villages.reverse();
  const second = await buildInput(input, { allowSynthetic: true });
  assert.deepEqual(first.bytes, second.bytes);
  assert.equal(Object.keys(first.region.positions).length, 5);
  const canonical =
    first.region.positions['300100_2700100'].registrations[
      '300100_2700100~99000010001~1'
    ];
  assert.equal(
    canonical.addresses['300100_2700100~99000010001~1~太平路1號'],
    2,
  );
  assert.ok(
    first.region.positions['300100.00000000001_2700100'].registrations[
      '300100.00000000001_2700100~99000010001~1'
    ].addresses['300100.00000000001_2700100~99000010001~1~太平路1號'],
  );
});

test('Douliu is byte-reproducible after reordering all input rows and villages in a different directory', needsData, async () => {
  const zlib = require('node:zlib');
  const input = JSON.parse(
    zlib.gunzipSync(fs.readFileSync('data/regions/10009010/input.json.gz')),
  );
  const original = await buildInput(input);
  const sourceRows = input.addresses.map((row) => row.sourceRow).reverse();
  input.addresses.forEach((row, index) => {
    row.sourceRow = sourceRows[index];
  });
  input.addresses.reverse();
  input.villages.reverse();
  const reordered = await buildInput(input);
  assert.equal(reordered.region.generation, original.region.generation);
  assert.equal(sha256(reordered.bytes), sha256(original.bytes));
  const withoutGeneration = JSON.parse(original.bytes);
  delete withoutGeneration.generation;
  assert.equal(
    original.region.generation,
    sha256(JSON.stringify(withoutGeneration) + '\n'),
  );
  assert.equal(
    original.region.sources.addresses.sha256,
    '3c58d6088c21fdbf428021ce2ef88e173a546dace7189e8528b94fd9a9ff3160',
  );
  assert.equal(
    original.region.sources.villages.sha256,
    '7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb',
  );
  assert.doesNotMatch(
    original.bytes.toString(),
    /normalized-region-|\.cache\//,
  );
});

test('a mismatched normalized input hash stops before touching an existing package', needsData, async () => {
  const { runBuild } = require('../scripts/build-region.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-hash-'));
  try {
    fs.copyFileSync(
      'data/regions/10009010/input.json.gz',
      path.join(dir, 'input.json.gz'),
    );
    fs.copyFileSync(
      'data/regions/10009010/input-manifest.json',
      path.join(dir, 'input-manifest.json'),
    );
    fs.appendFileSync(path.join(dir, 'input.json.gz'), 'tampered');
    const outputPath = path.join(dir, 'region.json');
    fs.writeFileSync(outputPath, 'existing package');
    await assert.rejects(
      runBuild({ inputPath: path.join(dir, 'input.json.gz'), outputPath }),
      /SHA-256/,
    );
    assert.equal(fs.readFileSync(outputPath, 'utf8'), 'existing package');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('edges and label points reference registration and position keys', async () => {
  const { region } = await buildInput(regionA, { allowSynthetic: true });
  // Two close neighborhoods create a shared cell edge in a shell; the original controls are far apart.
  const input = structuredClone(regionA);
  input.addresses.push({
    ...input.addresses[1],
    sourceRow: 6,
    neighborhood: '5',
    x: '300120',
    y: '2700100',
  });
  const { region: r } = await buildInput(input, { allowSynthetic: true });
  const edges = Object.entries(r.positions).flatMap(([, p]) =>
    Object.entries(p.registrations).flatMap(([a, s]) =>
      (s.edges ?? []).map(([b]) => [a, b]),
    ),
  );
  assert.ok(edges.length > 0);
  for (const [a, b] of edges) {
    assert.ok(r.positions[a.split('~')[0]].registrations[a]);
    assert.ok(r.positions[b.split('~')[0]].registrations[b]);
  }
  for (const key of Object.values(region.villages['99000010001'].labels))
    assert.ok(region.positions[key]);
});

test('the legacy single-file build reads only normalized inputs and pins city bytes with approved edges', needsData, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-legacy-offline-'));
  try {
    fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    fs.cpSync(
      'scripts/region-builder',
      path.join(dir, 'scripts/region-builder'),
      { recursive: true },
    );
    for (const name of ['build-data.cjs', 'projection.cjs'])
      fs.copyFileSync(
        path.join('scripts', name),
        path.join(dir, 'scripts', name),
      );
    fs.mkdirSync(path.join(dir, 'data/regions'), { recursive: true });
    fs.cpSync(
      'data/regions/10009010',
      path.join(dir, 'data/regions/10009010'),
      { recursive: true },
    );
    const result = spawnSync(process.execPath, ['scripts/build-data.cjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      sha256(fs.readFileSync(path.join(dir, '.build/city-data.json'))),
      edgeBaseline.legacyCityDataSha256,
    );
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('npm run build:legacy produces the pinned legacy HTML without installed packages or region output', needsData, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'region-legacy-build-'));
  try {
    for (const name of ['scripts', 'src', 'data'])
      fs.cpSync(name, path.join(dir, name), { recursive: true });
    fs.copyFileSync('package.json', path.join(dir, 'package.json'));
    const result = spawnSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'build:legacy'],
      {
        cwd: dir,
        encoding: 'utf8',
        shell: process.platform === 'win32',
        env: { ...process.env, npm_config_offline: 'true' },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const html = fs.readFileSync(path.join(dir, 'dist/Douliu-TGOS-Map.html'));
    assert.equal(
      html.length,
      formalBaseline.legacyHtml.bytes,
    );
    assert.equal(
      sha256(html),
      formalBaseline.legacyHtml.sha256,
    );
    assert.equal(fs.existsSync(path.join(dir, 'dist/regions')), false);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
