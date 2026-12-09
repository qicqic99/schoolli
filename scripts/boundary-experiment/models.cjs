const { contains } = require('./data.cjs');

const RADIUS = 50;
const SIDES = 40;
const NEIGHBORS = 7;
const MIN_SUPPORT = 2;
const DISTANCE_OFFSET = 10;
const TIE_TOLERANCE = 1e-7;
const disk = Array.from({ length: SIDES }, (_, i) =>
  [RADIUS * Math.cos(i * Math.PI / 20), RADIUS * Math.sin(i * Math.PI / 20)]);

function bin(x, y) {
  return Math.floor(x / 100) + ',' + Math.floor(y / 100);
}

function nearby(model, x, y, maxDistance) {
  const points = [];
  const bx = Math.floor(x / 100), by = Math.floor(y / 100);
  for (let u = bx - 1; u <= bx + 1; u++) {
    for (let v = by - 1; v <= by + 1; v++) {
      for (const point of model.bins.get(u + ',' + v) || []) {
        const dx = point.x - x, dy = point.y - y, distance2 = dx * dx + dy * dy;
        if (distance2 <= maxDistance ** 2) points.push({ point, dx, dy, distance2 });
      }
    }
  }
  return points;
}

function train(data, heldOut = () => false) {
  const models = new Map(data.villages.map(({ name, displayRing }) =>
    [name, { ring: displayRing, bins: new Map(), cells: new Map(), counts: new Map() }]));
  const labelsAt = new Map();
  const included = data.observations.filter(({ location }) => !heldOut(location.key));
  for (const { location } of included) labelsAt.set(location.key, (labelsAt.get(location.key) || 0) + 1);
  for (const observation of included) {
    const { village, registeredInside, location: { key, x, y }, neighborhood } = observation;
    if (!registeredInside) continue;
    const model = models.get(village), conflict = labelsAt.get(key) > 1;
    const bucket = bin(x, y);
    if (!model.bins.has(bucket)) model.bins.set(bucket, []);
    const list = model.bins.get(bucket);
    const point = { x, y, neighborhood, conflict, order: model.order || 0 };
    model.order = point.order + 1;
    list.push(point);
    if (!conflict) model.counts.set(neighborhood, (model.counts.get(neighborhood) || 0) + 1);
  }
  return models;
}

function cut(poly, dx, dy, limit) {
  const out = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    const da = a[0] * dx + a[1] * dy - limit, db = b[0] * dx + b[1] * dy - limit;
    if ((da <= 0) !== (db <= 0)) {
      const t = da / (da - db);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
    if (db <= 0) out.push(b);
  }
  return out;
}

function cell(model, point) {
  if (model.cells.has(point)) return model.cells.get(point);
  const neighbors = nearby(model, point.x, point.y, 2 * RADIUS)
    .filter(({ distance2 }) => distance2 > 0).sort((a, b) => a.distance2 - b.distance2);
  let poly = disk;
  for (const { dx, dy, distance2 } of neighbors) poly = cut(poly, dx, dy, distance2 / 2);
  const compact = poly.flatMap(([x, y]) => [Math.round(x * 100), Math.round(y * 100)]);
  model.cells.set(point, compact);
  return compact;
}

function estimate(model, x, y) {
  if (!model || !contains(x, y, model.ring)) return { A: null, B: null, nearest: null, density: 0 };
  // A uses the displayed, centimeter-rounded 40-gons. Retain candidates in a
  // bounding square to allow small outward rounding at a polygon's edge.
  const nearbyPoints = nearby(model, x, y, RADIUS * Math.SQRT2);
  const candidates = nearbyPoints.filter(({ dx, dy }) => Math.abs(dx) <= RADIUS && Math.abs(dy) <= RADIUS);
  // Farther cells cannot contain the query after at most half a centimeter
  // of rounding in each coordinate. Test plausible cells in display order.
  const nearestDistance = Math.sqrt(Math.min(Infinity, ...nearbyPoints.map(p => p.distance2)));
  // Across almost coincident sites a small rounding shift can change point-in-
  // polygon even beyond a distance tolerance, so use only the circumradius.
  const possible = candidates.filter(({ point, distance2 }) => !point.conflict &&
    distance2 <= (RADIUS + Math.SQRT2 / 200) ** 2).sort((a, b) => a.point.order - b.point.order);
  let A = null;
  for (const { point, distance2 } of possible) {
    const compact = cell(model, point);
    const ring = [];
    for (let i = 0; i < compact.length; i += 2) {
      ring.push([point.x + compact[i] / 100, point.y + compact[i + 1] / 100]);
    }
    if (contains(x, y, ring)) {
      A = { neighborhood: point.neighborhood, distance: Math.sqrt(distance2) };
      break;
    }
  }
  return { A, B: vote(candidates), nearest: nearestDistance <= RADIUS ? nearestDistance : null,
    density: candidates.filter(p => !p.point.conflict && p.distance2 <= RADIUS ** 2).length };
}

function vote(candidates) {
  const neighbors = candidates.filter(p => p.distance2 <= RADIUS ** 2)
    .sort((a, b) => a.distance2 - b.distance2 || a.point.order - b.point.order);
  if (!neighbors.length || neighbors.some(p => p.point.conflict &&
      p.distance2 <= neighbors[0].distance2 + TIE_TOLERANCE)) return null;
  const eligible = neighbors.filter(p => !p.point.conflict);
  if (eligible.length > NEIGHBORS &&
      eligible[NEIGHBORS].distance2 - eligible[NEIGHBORS - 1].distance2 <= TIE_TOLERANCE) return null;
  const weights = new Map();
  let total = 0;
  for (const { point, distance2 } of eligible.slice(0, NEIGHBORS)) {
    const weight = 1 / (DISTANCE_OFFSET + Math.sqrt(distance2));
    if (!weights.has(point.neighborhood)) weights.set(point.neighborhood, { weight: 0, support: 0 });
    const result = weights.get(point.neighborhood);
    result.weight += weight;
    result.support++;
    total += weight;
  }
  const [winner, runnerUp] = [...weights].sort((a, b) => b[1].weight - a[1].weight);
  if (!winner || winner[1].support < MIN_SUPPORT ||
      (runnerUp && Math.abs(winner[1].weight - runnerUp[1].weight) <= Number.EPSILON)) return null;
  return { neighborhood: winner[0], share: winner[1].weight / total };
}

module.exports = { cell, train, estimate, vote, RADIUS, SIDES, NEIGHBORS, MIN_SUPPORT, DISTANCE_OFFSET, TIE_TOLERANCE };
