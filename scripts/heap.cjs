const v8 = require('node:v8');
const { spawnSync } = require('node:child_process');

/**
 * The index stage keeps every region package and normalized input in memory.
 * With 352 regions that exceeds Node's default heap, so a CLI that needs more
 * restarts itself once with a larger limit instead of failing part-way.
 */
function ensureHeap(megabytes) {
  if (process.env.SCHOOL_MAP_HEAP_RESTARTED === '1') return;
  if (v8.getHeapStatistics().heap_size_limit >= megabytes * 0.9 * 1024 * 1024) return;
  const result = spawnSync(process.execPath, [`--max-old-space-size=${megabytes}`, ...process.execArgv, ...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, SCHOOL_MAP_HEAP_RESTARTED: '1' },
  });
  process.exit(result.status ?? 1);
}
module.exports = { ensureHeap };
