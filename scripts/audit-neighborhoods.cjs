#!/usr/bin/env node
// The audit has its own source reconstruction and never imports the exporter.
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const python = process.env.DOULIU_GEOJSON_PYTHON || path.join(root, '.build', 'geojson-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const result = spawnSync(python, [path.join(__dirname, 'neighborhood-audit/audit.py'), ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, PROJ_NETWORK: 'OFF', PYTHONDONTWRITEBYTECODE: '1' },
});
if (result.error) console.error(`獨立驗收需要 README 所列鎖版 Python 環境：${result.error.message}`);
process.exitCode = result.status ?? 1;
