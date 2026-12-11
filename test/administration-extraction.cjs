const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
test('administration extraction identifies missing pinned raw sources without publishing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'administration-'));
  try {
    const run = spawnSync(
      'python3',
      [
        '-I',
        'scripts/extract-administration.py',
        '--cache-dir',
        dir,
        '--output-dir',
        path.join(dir, 'out'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Missing.*https:\/\//s);
    assert.equal(fs.existsSync(path.join(dir, 'out')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test(
  'pinned raw extraction publishes reproducible national administrative assets',
  {
    skip: !fs.existsSync(
      path.join(
        os.homedir(),
        '.cache/taiwan-school-district-map/raw/nlsc-administration-20261211',
      ),
    ),
  },
  () => {
    const zlib = require('node:zlib');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'administration-'));
    try {
      const run = spawnSync(
        'python3',
        ['-I', 'scripts/extract-administration.py', '--output-dir', dir],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.stderr);
      const bytes = fs.readFileSync(path.join(dir, 'input.json.gz'));
      const data = JSON.parse(zlib.gunzipSync(bytes));
      assert.ok(
        zlib.gzipSync(JSON.stringify(data.counties), { level: 9 }).length +
          zlib.gzipSync(JSON.stringify(data.regions), { level: 9 }).length <
          400000,
        'overview boundaries leave headroom within 500 KB budget',
      );
      assert.equal(data.counties.length, 22);
      assert.equal(data.regions.length, 368);
      assert.ok(
        data.villages.some(
          (v) => v.name === '文化里' && v.regionCode === '10009010',
        ),
      );
      assert.equal(
        data.sources.villages.sha256,
        '7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb',
      );
      assert.ok(
        data.counties.every(
          (c) =>
            c.geometry.type === 'MultiPolygon' || c.geometry.type === 'Polygon',
        ),
      );
      const again = spawnSync(
        'python3',
        ['-I', 'scripts/extract-administration.py', '--output-dir', dir],
        { encoding: 'utf8' },
      );
      assert.equal(again.status, 0, again.stderr);
      assert.deepEqual(fs.readFileSync(path.join(dir, 'input.json.gz')), bytes);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
test(
  'road-count extraction pins the 113-year national/Yunlin scaling denominator',
  {
    skip: !fs.existsSync(
      path.join(
        os.homedir(),
        '.cache/taiwan-school-district-map/raw/ris-roads-113',
      ),
    ),
  },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'road-counts-'));
    try {
      const file = path.join(dir, 'counts.json');
      const run = spawnSync(
        'python3',
        ['-I', 'scripts/extract-road-counts.py', '--output', file],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.stderr);
      const counts = JSON.parse(fs.readFileSync(file));
      assert.equal(counts.national, 35224);
      assert.equal(counts.yunlin, 1981);
      assert.equal(
        counts.source.sha256,
        '508a4b45608cc6adb85d0d104aa06b0326fefdd1ce80595558eec9f0b33397a2',
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
test(
  'the national snapshot retains all unnamed source geometries for separate boundary assets',
  {
    skip: !fs.existsSync(
      path.join(
        os.homedir(),
        '.cache/taiwan-school-district-map/raw/nlsc-administration-20261211',
      ),
    ),
  },
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'administration-geometries-'),
    );
    try {
      const run = spawnSync(
        'python3',
        ['-I', 'scripts/extract-administration.py', '--output-dir', dir],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.stderr);
      const data = JSON.parse(
        require('node:zlib').gunzipSync(
          fs.readFileSync(path.join(dir, 'input.json.gz')),
        ),
      );
      const unnamed = data.villages.filter((v) => !v.name);
      assert.equal(unnamed.length, 206);
      assert.ok(
        unnamed.every(
          (v) => /[SIPR]/.test(v.code) && v.geometry?.coordinates.length,
        ),
      );
      assert.equal(data.villages.filter((v) => v.name).length, 7780);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
