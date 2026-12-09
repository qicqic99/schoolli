const clip = require('polyclip-ts');

const bits = new DataView(new ArrayBuffer(8));
function exactInteger(value) {
  bits.setFloat64(0, value);
  const raw = bits.getBigUint64(0), exponent = Number((raw >> 52n) & 2047n);
  const mantissa = (raw & ((1n << 52n) - 1n)) | (exponent ? 1n << 52n : 0n);
  const integer = mantissa << BigInt(exponent ? exponent - 1 : 0);
  return raw >> 63n ? -integer : integer;
}
function orientation(a, b, c) {
  const left = (b[0] - a[0]) * (c[1] - a[1]);
  const right = (b[1] - a[1]) * (c[0] - a[0]);
  const determinant = left - right;
  if (Math.abs(determinant) > (Math.abs(left) + Math.abs(right)) * Number.EPSILON * 4) return Math.sign(determinant);
  // Exact binary arithmetic distinguishes a real narrow sliver from a collinear cell.
  const ax = exactInteger(a[0]), ay = exactInteger(a[1]);
  const result = (exactInteger(b[0]) - ax) * (exactInteger(c[1]) - ay) - (exactInteger(b[1]) - ay) * (exactInteger(c[0]) - ax);
  return result > 0n ? 1 : result < 0n ? -1 : 0;
}
function samePoint(a, b) { return a[0] === b[0] && a[1] === b[1]; }
function onSegment(p, a, b) {
  return orientation(a, b, p) === 0 && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}
function segmentsMeet(a, b, c, d) {
  const x = orientation(a, b, c), y = orientation(a, b, d), u = orientation(c, d, a), v = orientation(c, d, b);
  return (x * y < 0 && u * v < 0) || (!x && onSegment(c, a, b)) || (!y && onSegment(d, a, b)) || (!u && onSegment(a, c, d)) || (!v && onSegment(b, c, d));
}
function signedArea(ring) {
  const [x, y] = ring[0];
  let area = 0;
  for (let i = 1; i < ring.length - 1; i++) area += (ring[i][0] - x) * (ring[i + 1][1] - y) - (ring[i + 1][0] - x) * (ring[i][1] - y);
  return area / 2;
}
function cleanRing(input, context) {
  const ring = [];
  for (const point of input) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error(`${context}: 座標必須是有限二維數值`);
    if (!ring.length || !samePoint(point, ring.at(-1))) ring.push(point);
  }
  while (ring.length > 1 && samePoint(ring[0], ring.at(-1))) ring.pop();
  if (ring.length < 3 || ring.every(p => orientation(ring[0], ring[1], p) === 0)) return null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], previous = ring[(i + ring.length - 1) % ring.length];
    if (orientation(previous, a, b) === 0 && (onSegment(previous, a, b) || onSegment(b, previous, a))) throw new Error(`${context}: 自交或回折環`);
    for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue;
      if (segmentsMeet(a, b, ring[j], ring[(j + 1) % ring.length])) throw new Error(`${context}: 自交環 (edge ${i}, ${j})`);
    }
  }
  ring.push(ring[0]);
  if (signedArea(ring) === 0) throw new Error(`${context}: 無法確認正面積拓撲`);
  return ring;
}

function validateGroup(group, neighborhood) {
  if (!group || typeof group.name !== 'string' || !Array.isArray(group.neis) || !Array.isArray(group.sites) || !Array.isArray(group.cells) || !Array.isArray(group.ring)) throw new Error('里資料契約錯誤');
  const registered = new Set(group.neis);
  if (registered.size !== group.neis.length || group.neis.some(n => !Number.isSafeInteger(n) || n <= 0)) throw new Error(`${group.name}: 登記鄰號必須是唯一正整數`);
  if (!registered.has(neighborhood)) throw new Error(`${group.name} 鄰 ${neighborhood}: 未登記鄰號`);
  const mask = cleanRing(group.ring, `${group.name} 里界`);
  if (!mask) throw new Error(`${group.name} 里界: 必須有正面積`);
  for (const [index, site] of group.sites.entries()) {
    const context = `${group.name} 鄰 ${site?.[2] ?? '?'} cell ${index}`;
    if (!Array.isArray(site) || site.length < 4 || !site.slice(0, 2).every(Number.isFinite)) throw new Error(`${context}: 種子座標必須有限`);
    if (!Number.isSafeInteger(site[2]) || !registered.has(site[2])) throw new Error(`${context}: 鄰號不在登記清單`);
    if (!Number.isSafeInteger(site[3]) || site[3] < 0 || site[3] > 15) throw new Error(`${context}: 旗標必須是 0 至 15 的整數`);
  }
  const seen = new Set();
  for (const cell of group.cells) {
    const index = cell?.[0], site = group.sites[index];
    const context = `${group.name} 鄰 ${site?.[2] ?? '?'} cell ${index}`;
    if (!Array.isArray(cell) || cell.length !== 2 || !Number.isSafeInteger(index) || index < 0 || index >= group.sites.length) throw new Error(`${context}: cell 索引無效`);
    if (seen.has(index)) throw new Error(`${context}: 重複索引`);
    seen.add(index);
    if ((site[3] & 3) !== 0) throw new Error(`${context}: 不合格種子旗標`);
    const flat = cell[1];
    if (!Array.isArray(flat) || flat.length % 2) throw new Error(`${context}: 偏移必須成對`);
    if (!flat.every(Number.isSafeInteger)) throw new Error(`${context}: 偏移必須是有限整數`);
  }
  for (const [index, site] of group.sites.entries()) {
    if ((site[3] & 3) === 0 && !seen.has(index)) throw new Error(`${group.name} 鄰 ${site[2]} cell ${index}: 遺漏合格種子索引`);
  }
  return mask;
}

/** Reconstruct the displayed metric cells, clip to their village and union one registered neighborhood. */
function buildNeighborhoodGeometry(group, neighborhood) {
  const polygons = [];
  let seedCount = 0;
  const cellStats = { positive_area: [], degenerate: [], pure_contact: [], empty: [] };
  const mask = validateGroup(group, neighborhood);
  for (const [index, flat] of [...group.cells].sort((a, b) => a[0] - b[0])) {
    const [x, y, n] = group.sites[index];
    if (n !== neighborhood) continue;
    seedCount++;
    const coordinates = [];
    for (let j = 0; j < flat.length; j += 2) coordinates.push([x + flat[j] / 100, y + flat[j + 1] / 100]);
    const ring = cleanRing(coordinates, `${group.name} 鄰 ${n} cell ${index}`);
    if (!ring) { cellStats.degenerate.push(index); continue; }
    let clipped;
    try { clipped = clip.intersection([ring], [mask]); }
    catch (error) { throw new Error(`${group.name} 鄰 ${n} cell ${index}: intersection 失敗: ${error.message}`); }
    if (clipped.length) {
      cellStats.positive_area.push(index);
      polygons.push(...clipped);
    } else {
      const touches = ring.slice(1).some((b, j) => mask.slice(1).some((d, k) => segmentsMeet(ring[j], b, mask[k], d)));
      cellStats[touches ? 'pure_contact' : 'empty'].push(index);
    }
  }
  let union;
  try { union = polygons.length ? clip.union(...polygons) : []; }
  catch (error) { throw new Error(`${group.name} 鄰 ${neighborhood} cells ${cellStats.positive_area.join(',')}: union 失敗: ${error.message}`); }
  return { polygons: union, seedCount, cellStats };
}
module.exports = { buildNeighborhoodGeometry, signedArea, cleanRing, validateGroup };
