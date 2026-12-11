const { hash } = require('./legacy-view.cjs');

function edgeRows(region) {
  return Object.values(region.positions).flatMap((position) =>
    Object.entries(position.registrations).flatMap(([from, registration]) =>
      (registration.edges ?? []).map(([to, ...coordinates]) => [
        from,
        to,
        ...coordinates,
      ]),
    ),
  );
}

function edgeHash(region) {
  const rows = edgeRows(region).sort((a, b) =>
    JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'),
  );
  return hash(rows);
}

function edgeMap(rows) {
  const result = new Map();
  for (const [from, to, x1, y1, x2, y2] of rows) {
    const key = JSON.stringify([from, to].sort());
    if (result.has(key)) throw new Error(`Duplicate edge pair: ${key}`);
    result.set(key, [
      [x1, y1],
      [x2, y2],
    ]);
  }
  return result;
}

function compareEdges(referenceRows, region) {
  const reference = edgeMap(referenceRows),
    current = edgeMap(edgeRows(region));
  const result = {
    legacyPairs: reference.size,
    canonicalPairs: current.size,
    changed: 0,
    missing: 0,
    extra: 0,
    maxEndpointDisplacementM: 0,
    largestExample: null,
  };
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (const [key, oldEdge] of reference) {
    const newEdge = current.get(key);
    if (!newEdge) {
      result.missing++;
      continue;
    }
    // Minimise over endpoint direction; owning registration is deliberately ignored.
    const displacement = Math.min(
      Math.max(
        distance(oldEdge[0], newEdge[0]),
        distance(oldEdge[1], newEdge[1]),
      ),
      Math.max(
        distance(oldEdge[0], newEdge[1]),
        distance(oldEdge[1], newEdge[0]),
      ),
    );
    if (displacement > 0) result.changed++;
    if (displacement > result.maxEndpointDisplacementM) {
      result.maxEndpointDisplacementM = displacement;
      result.largestExample = {
        registrations: JSON.parse(key),
        original: oldEdge,
        canonical: newEdge,
      };
    }
  }
  result.extra = [...current.keys()].filter(
    (key) => !reference.has(key),
  ).length;
  return result;
}

module.exports = { edgeRows, edgeHash, compareEdges };
