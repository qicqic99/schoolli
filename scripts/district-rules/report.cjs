const { isAddressCondition } = require('./address.cjs');
function createRulesReport({ inventoryReport, unmappedLocalities, input, all, local, source }) {
  return {
    ...inventoryReport,
    rulesWithoutAddresses: [],
    unmappedLocalities: unmappedLocalities.map((s) => ({
      statementId: s.id,
      rowId: s.rowId,
      locality: s.scope.locality,
      records: input.addresses.filter((a) => a.locality === s.scope.locality)
        .length,
    })),
    interpretations: all
      .filter((s) => s.interpretation)
      .map((s) => ({ ...source(s), ...s.interpretation })),
    branchRecords: local
      .filter((s) => isAddressCondition(s.condition))
      .map((s) => ({
        statementId: s.id,
        rowId: s.rowId,
        level: s.level,
        records: 0,
      })),
    fallbackRecords: { primary: 0, junior: 0 },
    addressConditionFailures: [],
    pendingRecords: { primary: 0, junior: 0 },
    unpairedStatements: local.filter((s) => s.unpaired).map(source),
    sameSchoolRefinements: [],
    crossSchoolOverrides: [],
  };
}
module.exports = { createRulesReport };
