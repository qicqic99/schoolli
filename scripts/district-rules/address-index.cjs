const { positionKey, registrationKey, addressKey, addressText, neighborhoodNumber } = require('../region-builder/keys.cjs');
const { resolveVillageName } = require('../region-builder/aliases.cjs');
/** Index validated source records using the same lossless keys as the package. */
function buildAddressIndex(input) {
  const rowsByUnit = new Map();
  const aliases = new Map(input.config.aliases.map((alias) => [alias.from, alias]));
  for (const raw of input.addresses) {
    const name = resolveVillageName(raw.village, aliases);
    const v = input.villages.find((v) => v.name === name),
      n = neighborhoodNumber(raw.neighborhood);
    const unit = v.code + '/' + n,
      k = addressKey(
        registrationKey(positionKey(raw), v.code, n),
        addressText(raw),
      );
    if (!rowsByUnit.has(unit)) rowsByUnit.set(unit, []);
    rowsByUnit.get(unit).push({ ...raw, key: k });
  }
  const neighborhoodsByVillage = new Map(input.villages.map((village) => [village.code, new Set()]));
  for (const unit of rowsByUnit.keys()) {
    const [villageCode, number] = unit.split('/');
    neighborhoodsByVillage.get(villageCode).add(Number(number));
  }
  for (const [code, numbers] of neighborhoodsByVillage)
    neighborhoodsByVillage.set(code, new Set([...numbers].sort((a, b) => a - b)));
  return { rowsByUnit, neighborhoodsByVillage };
}
module.exports = { buildAddressIndex };
