function compareIds(a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }
function branchSources(branches) {
  return [...new Map(branches.flatMap((branch) => branch.result.sources)
    .map((source) => [source.statementId, source])).values()];
}
module.exports = { compareIds, branchSources };
