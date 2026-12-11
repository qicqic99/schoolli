const { neighborhoodSet } = require('./neighborhood-set.cjs');
const SCOPE_KINDS = {
  county: { rank: 0, local: false, village: false },
  region: { rank: 1, local: true, village: false },
  village: { rank: 2, local: true, village: true },
  neighborhoods: { rank: 3, local: true, village: true },
  local: { rank: 3, local: true, village: true },
  unmapped: { rank: 3, local: true, village: false, unmapped: true },
};
function scopeDefinition(scope) { return Object.hasOwn(SCOPE_KINDS, scope.kind) ? SCOPE_KINDS[scope.kind] : undefined; }
function isLocalScope(scope, regionCode) {
  return scopeDefinition(scope)?.local && scope.regionCode === regionCode;
}
function rank(statement) { return scopeDefinition(statement.scope).rank; }
function matches(statement, regionCode, villageCode, number) {
  const scope = statement.scope, definition = scopeDefinition(scope);
  if (!isLocalScope(scope, regionCode) || definition.unmapped) return false;
  if (!definition.village) return true;
  return scope.villageCode === villageCode && neighborhoodSet(scope.neighborhoods, scope.exclude).contains(number);
}
module.exports = { scopeDefinition, isLocalScope, rank, matches };
