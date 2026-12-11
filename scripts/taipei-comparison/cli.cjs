const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const python = process.env.DOULIU_GEOJSON_PYTHON || path.join(root, '.build/geojson-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const [mode, ...args] = process.argv.slice(2);
const command = mode === 'test'
  ? ['-I', '-m', 'unittest', 'discover', '-s', 'test/taipei-comparison', '-v', ...args]
  : mode === 'run' ? ['-I', path.join(__dirname, 'run.py'), ...args] : null;
if (!command) throw new Error('Usage: node scripts/taipei-comparison/cli.cjs <test|run>');
const result = spawnSync(python, command, { cwd: root, stdio: 'inherit' });
if (result.error) throw new Error(`無法啟動鎖版 Python：${result.error.message}；請依 README 建立環境或設定 DOULIU_GEOJSON_PYTHON`);
process.exitCode = result.status ?? 1;
