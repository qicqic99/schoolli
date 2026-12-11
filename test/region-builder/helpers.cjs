const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { runBuild } = require('../../scripts/build-region.cjs');
async function buildInput(input, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'normalized-region-'));
  try {
    const bytes = zlib.gzipSync(JSON.stringify(input), { level: 9 });
    const inputPath = path.join(dir, 'input.json.gz'),
      outputPath = path.join(dir, 'region.json');
    fs.writeFileSync(inputPath, bytes);
    fs.writeFileSync(
      path.join(dir, 'input-manifest.json'),
      JSON.stringify({
        formatVersion: 1,
        file: 'input.json.gz',
        bytes: bytes.length,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      }),
    );
    const region = await runBuild({ inputPath, outputPath, ...options });
    return { region, bytes: fs.readFileSync(outputPath) };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}
module.exports = { buildInput };
