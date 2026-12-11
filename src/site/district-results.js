/** Membership in an already resolved result: belonging, pending, or null. No I/O. */
export function membership(result, code) {
  if (!result?.schools.includes(code)) return null;
  if (result.kind === 'pending') return 'pending';
  if (result.kind === 'byStudent') {
    const states = result.branches.map((b) => membership(b.result, code));
    return states.includes('belonging')
      ? 'belonging'
      : states.includes('pending')
        ? 'pending'
        : null;
  }
  return 'belonging';
}

/** Resolve a stored per-address decision; missing branches reject corrupted data with context. */
export function addressResult(data, row, level) {
  const result = data.districts[`${row.villageCode}/${row.neighborhood}`][level];
  if (result.kind !== 'byAddress') return result;
  const branchId = data.addressDistricts?.[row.key]?.[level];
  const resolved = result.branches.find(branch => branch.id === branchId)?.result;
  if (!resolved) throw new Error(`${data.region.code} ${row.key} ${level}: missing address branch ${branchId}`);
  return resolved;
}
