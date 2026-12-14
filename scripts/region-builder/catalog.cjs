const fs = require('node:fs');
const path = require('node:path');

/** Pair each normalized regional input with its single governing announcement. */
function regionCatalog(dataDir) {
  const rulesDir = path.join(dataDir, 'district-rules');
  const rulesPaths = fs.readdirSync(rulesDir).sort()
    .map(name => path.join(rulesDir, name, 'rules.json'))
    .filter(file => fs.existsSync(file));
  const rulesByRegion = new Map();
  for (const rulesPath of rulesPaths) {
    const { announcement } = JSON.parse(fs.readFileSync(rulesPath));
    for (const code of announcement.regions) {
      if (!/^\d{8}$/.test(code) || !code.startsWith(announcement.countyCode))
        throw new Error(`${announcement.id}: inconsistent region ${code} for county ${announcement.countyCode}`);
      if (rulesByRegion.has(code)) throw new Error(`${code}: expected exactly one announcement`);
      rulesByRegion.set(code, rulesPath);
    }
  }
  const regionsDir = path.join(dataDir, 'regions');
  const regions = [];
  for (const code of fs.readdirSync(regionsDir).sort()) {
    const inputPath = path.join(regionsDir, code, 'input.json.gz');
    if (!fs.existsSync(inputPath)) continue;
    const rulesPath = rulesByRegion.get(code);
    if (!rulesPath) throw new Error(`${code}: expected exactly one announcement`);
    regions.push({ code, inputPath, rulesPath });
  }
  return { regions, rulesPaths };
}
module.exports = { regionCatalog };
