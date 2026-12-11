// Rotation changes only the stored start vertex, preserving direction and geometry.
function canonicalCell(cell) {
  if (!cell.length) return cell;
  let start = 0;
  for (let candidate = 2; candidate < cell.length; candidate += 2) {
    for (let offset = 0; offset < cell.length; offset++) {
      const difference =
        cell[(candidate + offset) % cell.length] -
        cell[(start + offset) % cell.length];
      if (difference === 0) continue;
      if (difference < 0) start = candidate;
      break;
    }
  }
  return [...cell.slice(start), ...cell.slice(0, start)];
}

module.exports = { canonicalCell };
