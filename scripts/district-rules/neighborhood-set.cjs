/** A positive-integer neighborhood set, including whole-village exclusions. */
function neighborhoodSet(included, excluded = []) {
  function intervals(values) {
    return values.map((value) => {
      const range = Array.isArray(value) ? value : [value, value];
      const [from, to] = range;
      if (range.length !== 2 || !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) || from <= 0 || to < from)
        throw new Error('invalid neighborhood group');
      return [from, to];
    });
  }
  let ranges = included === undefined ? [[1, Infinity]] : intervals(included);
  for (const [from, to] of intervals(excluded))
    ranges = ranges.flatMap(([start, end]) => end < from || start > to ? [[start, end]] : [
      ...(start < from ? [[start, from - 1]] : []),
      ...(end > to ? [[to + 1, end]] : []),
    ]);
  return {
    ranges,
    contains(number) { return ranges.some(([from, to]) => number >= from && number <= to); },
    expand() {
      if (ranges.some(([, to]) => !Number.isFinite(to)))
        throw new Error('whole-village set needs a registered neighborhood inventory to expand');
      return [...new Set(ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, index) => from + index)))].sort((a, b) => a - b);
    },
    overlaps(other) {
      return ranges.some(([from, to]) => other.ranges.some(([start, end]) => Math.max(from, start) <= Math.min(to, end)));
    },
  };
}
module.exports = { neighborhoodSet };
