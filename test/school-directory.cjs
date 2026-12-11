const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const python = process.env.DOULIU_GEOJSON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const { sha256 } = require('../scripts/region-builder/input.cjs');

function withOfficialFiles(check) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'moe-directory-'));
  try {
    // A tiny DBF/ZIP source supplies the independent NLSC county code.
    const dbf = Buffer.alloc(122);
    dbf.writeUInt32LE(1, 4); dbf.writeUInt16LE(97, 8); dbf.writeUInt16LE(25, 10);
    for (const [index, name, width] of [[0, 'COUNTYNAME', 16], [1, 'COUNTYCODE', 8]]) {
      dbf.write(name, 32+32*index); dbf[43+32*index] = 67; dbf[48+32*index] = width;
    }
    dbf[96] = 13; dbf.fill(32, 97); dbf.write('合成縣', 98); dbf.write('99000', 114);
    fs.writeFileSync(path.join(directory, 'county.dbf'), dbf);
    const archive = spawnSync(python, ['-I', '-c',
      "from pathlib import Path; from zipfile import ZipFile; import sys; p=Path(sys.argv[1]); z=ZipFile(p/'counties.zip','w'); z.writestr('synthetic.dbf',(p/'county.dbf').read_bytes()); z.close()", directory], { encoding: 'utf8' });
    assert.equal(archive.status, 0, archive.stderr);
    const source = (filename) => ({ filename, cacheDirectory: '.', url: 'https://example.invalid/'+filename,
      downloadDate: '2026-12-11', sha256: sha256(fs.readFileSync(path.join(directory, filename))) });
    const directories = ['primary', 'junior'].map((level, index) => {
      const filename = level+'.csv';
      fs.writeFileSync(path.join(directory, filename), '學年度,代碼,學校名稱,縣市名稱,地址\n115,99000'+index+',合成學校,[99]合成縣,合成路1號\n114,990009,前年度學校,[99]合成縣,舊址\n');
      return { ...source(filename), id: filename, level, academicYear: 115 };
    });
    fs.writeFileSync(path.join(directory, 'sources.json'), JSON.stringify({ academicYear: 115, directories,
      administration: { ...source('counties.zip'), version: 'synthetic' } }));
    const output = path.join(directory, 'snapshot.json');
    const run = (...extra) => spawnSync(python, ['-I', 'scripts/extract-school-directory.py', '--sources',
      path.join(directory, 'sources.json'), '--cache-dir', directory, '--output', output, ...extra], { encoding: 'utf8' });
    check({ run, output, directory });
  } finally { fs.rmSync(directory, { recursive: true }); }
}

test('the directory extraction CLI reproduces the school snapshot and rejects a changed snapshot in check mode', () => withOfficialFiles(({ run, output }) => {
  let result = run(); assert.equal(result.status, 0, result.stderr);
  const snapshot = JSON.parse(fs.readFileSync(output));
  assert.deepEqual(snapshot.schools.map((school) => [school.code, school.level, school.countyCode]),
    [['990000', 'primary', '99000'], ['990001', 'junior', '99000']]);
  assert.equal(snapshot.sources.directories[0].downloadDate, '2026-12-11');
  result = run('--check'); assert.equal(result.status, 0, result.stderr);
  fs.appendFileSync(output, ' ');
  result = run('--check'); assert.notEqual(result.status, 0); assert.match(result.stderr, /snapshot differs/);
}));

test('the directory extraction CLI rejects changed downloaded official bytes before reading school rows', () => withOfficialFiles(({ run, directory }) => {
  fs.appendFileSync(path.join(directory, 'primary.csv'), 'changed');
  const result = run();
  assert.notEqual(result.status, 0); assert.match(result.stderr, /SHA-256 mismatch/);
}));
