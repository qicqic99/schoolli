const { normalizeAddress } = require('../region-builder/input.cjs');
const { addressText } = require('../region-builder/keys.cjs');
const normalized = (value) => normalizeAddress(value).replace(/\s/g, '');
function isAddressCondition(condition) {
  return ['parity', 'range', 'addresses'].includes(condition?.kind);
}
function addressMatches(condition, row, failure = () => {}) {
  if (condition.kind === 'addresses')
    return condition.addresses
      .map(normalized)
      .includes(normalized(addressText(row)));
  if (
    condition.street !== undefined &&
    normalized(condition.street) !== normalized(row.street)
  )
    return false;
  if (condition.lane !== undefined && normalized(condition.lane) !== normalized(row.lane))
    return false;
  const field = condition.field || 'number',
    raw = normalized(row[field]);
  if (!raw && field === 'lane') {
    failure('巷欄空白');
    return false;
  }
  const match = /^\d+/.exec(raw);
  if (!match) {
    failure(field === 'lane' ? '無法取得巷整數' : '無法取得號整數');
    return false;
  }
  const n = Number(match[0]);
  if (condition.kind === 'range' && (n < condition.from || n > condition.to))
    return false;
  return !condition.parity || n % 2 === (condition.parity === 'odd' ? 1 : 0);
}
module.exports = { isAddressCondition, addressMatches, normalized };
function listedRow(text, street) {
  text = normalized(text);
  street = normalized(street || '');
  if (!text.startsWith(street)) return null;
  const rest = text.slice(street.length);
  const match =
    /^(?:(\d+(?:之\d+)?巷))?(?:(\d+(?:之\d+)?弄))?(\d+(?:之\d+)?號)$/.exec(
      rest,
    );
  return match
    ? {
        street,
        locality: '',
        lane: match[1] || '',
        alley: match[2] || '',
        number: match[3],
      }
    : null;
}
function definitionsOverlap(a, b) {
  if (a.kind === 'addresses' && b.kind === 'addresses')
    return a.addresses.some((text) =>
      b.addresses.map(normalized).includes(normalized(text)),
    );
  if (a.kind === 'addresses' || b.kind === 'addresses') {
    const [list, numeric] = a.kind === 'addresses' ? [a, b] : [b, a];
    return list.addresses.some((text) => {
      const row = listedRow(text, numeric.street);
      return row && addressMatches(numeric, row);
    });
  }
  if (
    a.street !== undefined &&
    b.street !== undefined &&
    normalized(a.street) !== normalized(b.street)
  )
    return false;
  if (a.lane !== undefined && b.lane !== undefined && normalized(a.lane) !== normalized(b.lane))
    return false;
  for (const [numeric, fixed] of [[a, b], [b, a]]) {
    if (numeric.field === 'lane' && fixed.lane !== undefined)
      return addressMatches(numeric, { street: numeric.street || '', lane: fixed.lane });
  }
  if ((a.field || 'number') !== (b.field || 'number')) return true;
  if (a.parity && b.parity && a.parity !== b.parity) return false;
  const low = Math.max(
    a.kind === 'range' ? a.from : 0,
    b.kind === 'range' ? b.from : 0,
  );
  const high = Math.min(
    a.kind === 'range' ? a.to : Infinity,
    b.kind === 'range' ? b.to : Infinity,
  );
  const parity = a.parity || b.parity;
  const first =
    parity && low % 2 !== (parity === 'odd' ? 1 : 0) ? low + 1 : low;
  return first <= high;
}
module.exports.definitionsOverlap = definitionsOverlap;
