const degrees = require('../projection.cjs');
const {
  neighborhoodNumber,
  positionKey,
  registrationKey,
  addressText,
  addressKey,
} = require('./keys.cjs');
const { resolveVillageName, aliasUsage } = require('./aliases.cjs');
const { polygonsOf } = require('./geometry.cjs');
const {
  OUTSIDE,
  CONFLICTING,
  DIFFERENT_NEAREST,
  TIED_NEAREST,
  EXCLUDED_FROM_PAINT,
} = require('./flags.cjs');
const { canonicalCell } = require('./cells.cjs');
function compute(input, { order = 'canonical' } = {}) {
  const aliases = new Map(
    input.config.aliases.map((alias) => [alias.from, alias]),
  );
  const villageByName = new Map(
    input.villages.map((village) => [village.name, village]),
  );
  const rows =
    order === 'legacy'
      ? [...input.addresses].sort(
          (a, b) =>
            (a.sourceRow ?? 0) - (b.sourceRow ?? 0) ||
            JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'),
        )
      : input.addresses
          .map((row) => {
            const village = villageByName.get(
              resolveVillageName(row.village, aliases),
            );
            const registration = registrationKey(
              positionKey(row),
              village.code,
              neighborhoodNumber(row.neighborhood),
            );
            return { row, key: addressKey(registration, addressText(row)) };
          })
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          .map(({ row }) => row);
  const rings = Object.fromEntries(
    input.villages.map((v) => [v.name, polygonsOf(v.geometry)]),
  );
  const boundaries = {};
  const aliasesWithCounts = aliasUsage(input.config.aliases, rows);
  function project([lon, lat]) {
    let x = 204500,
      y = 2623000;
    for (let i = 0; i < 3; i++) {
      const a = degrees(x, y),
        b = degrees(x + 1, y),
        c = degrees(x, y + 1),
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        ex = c[0] - a[0],
        ey = c[1] - a[1],
        det = dx * ey - ex * dy,
        u = lon - a[0],
        v = lat - a[1];
      x += (u * ey - v * ex) / det;
      y += (v * dx - u * dy) / det;
    }
    return [x, y];
  }
  function inside(x, y, p) {
    let ok = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [a, b] = p[j],
        [c, d] = p[i];
      if (b > y != d > y && x < ((c - a) * (y - b)) / (d - b) + a) ok = !ok;
    }
    return ok;
  }
  const groups = Object.fromEntries(
    Object.entries(rings).map(([name, g]) => {
      boundaries[name] = g.map((p) => p.map((r) => r.map(project)));
      return [
        name,
        {
          name,
          ring: boundaries[name][0][0],
          registrations: [],
          edges: [],
          labels: {},
        },
      ];
    }),
  );
  function inVillage(x, y, name) {
    return boundaries[name].some(
      (p) => inside(x, y, p[0]) && !p.slice(1).some((r) => inside(x, y, r)),
    );
  }
  const locations = new Map(),
    registrationByKey = new Map();
  for (const row of rows) {
    const name = resolveVillageName(row.village, aliases),
      neighborhood = neighborhoodNumber(row.neighborhood),
      position = positionKey(row),
      [x, y] = position.split('_').map(Number),
      key = registrationKey(
        position,
        villageByName.get(name).code,
        neighborhood,
      );
    if (!locations.has(position)) locations.set(position, new Set());
    locations.get(position).add(key);
    let registration = registrationByKey.get(key);
    if (!registration) {
      registration = {
        key,
        position,
        x,
        y,
        neighborhood,
        flags: 0,
        addresses: [],
        nearest: null,
      };
      registrationByKey.set(key, registration);
      groups[name].registrations.push(registration);
    }
    registration.addresses.push(addressText(row));
  }
  function cut(poly, dx, dy, limit) {
    const out = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j],
        b = poly[i],
        da = a[0] * dx + a[1] * dy - limit,
        db = b[0] * dx + b[1] * dy - limit;
      if (da <= 0 != db <= 0) {
        const t = da / (da - db);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
      if (db <= 0) out.push(b);
    }
    return out;
  }
  const disk = Array.from({ length: 40 }, (_, i) => [
    50 * Math.cos((i * Math.PI) / 20),
    50 * Math.sin((i * Math.PI) / 20),
  ]);
  let valid = 0,
    outsidePositions = new Set(),
    differentNearestCount = 0,
    ambiguity = 0,
    neiCount = 0,
    paintedNeighborhoodCount = 0;
  for (const g of Object.values(groups)) {
    const registrations = g.registrations,
      bins = new Map(),
      neighborhoods = new Set();
    const colorsUsed = new Set();
    for (const [i, s] of registrations.entries()) {
      const { x, y, neighborhood: n, position: k } = s,
        bin = Math.floor(x / 100) + ',' + Math.floor(y / 100);
      neighborhoods.add(n);
      if (!inVillage(x, y, g.name)) {
        s.flags |= OUTSIDE;
        outsidePositions.add(k);
      }
      if (locations.get(k).size > 1) s.flags |= CONFLICTING;
      if (!bins.has(bin)) bins.set(bin, []);
      bins.get(bin).push(i);
    }
    for (const [i, s] of registrations.entries()) {
      const { x, y, neighborhood: n } = s,
        near = [];
      const bx = Math.floor(x / 100),
        by = Math.floor(y / 100);
      let best = Infinity,
        nearest = -1,
        tie = false;
      function considerNearest(j, distance) {
        if (distance < best - 1e-7) {
          best = distance;
          nearest = j;
          tie = false;
        } else if (
          Math.abs(distance - best) < 1e-7 &&
          registrations[j].neighborhood !== registrations[nearest].neighborhood
        ) {
          tie = true;
        }
      }
      function inspect(j) {
        if (i === j) return;
        const t = registrations[j],
          dx = t.x - x,
          dy = t.y - y,
          d = dx * dx + dy * dy;
        if (!(t.flags & CONFLICTING)) considerNearest(j, d);
        if (d <= 10000 && !(t.flags & OUTSIDE) && d > 0)
          near.push([dx, dy, d, t.flags & CONFLICTING ? 0 : t.neighborhood, j]);
      }
      for (const du of [-1, 0, 1])
        for (const dv of [-1, 0, 1])
          for (const j of bins.get(bx + du + ',' + (by + dv)) || []) inspect(j);
      if (best >= 10000) {
        best = Infinity;
        nearest = -1;
        tie = false;
        for (let j = 0; j < registrations.length; j++) {
          if (j === i || registrations[j].flags & CONFLICTING) continue;
          const t = registrations[j],
            d = (x - t.x) ** 2 + (y - t.y) ** 2;
          considerNearest(j, d);
        }
      }
      if (!(s.flags & CONFLICTING) && nearest >= 0) {
        if (tie) {
          s.flags |= TIED_NEAREST;
          ambiguity++;
        } else if (registrations[nearest].neighborhood !== n) {
          s.flags |= DIFFERENT_NEAREST;
          s.nearest = registrations[nearest];
          differentNearestCount++;
        }
      }
      if (s.flags & EXCLUDED_FROM_PAINT) continue;
      valid++;
      colorsUsed.add(n);
      near.sort((a, b) => a[2] - b[2]);
      let poly = disk;
      for (const [dx, dy, d] of near) poly = cut(poly, dx, dy, d / 2);
      const compact = poly.flatMap(([a, b]) => [
        Math.round(a * 100),
        Math.round(b * 100),
      ]);
      s.cell = order === 'legacy' ? compact : canonicalCell(compact);
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k],
          b = poly[(k + 1) % poly.length],
          mx = (a[0] + b[0]) / 2,
          my = (a[1] + b[1]) / 2;
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02) continue;
        const t = near.find(
          ([dx, dy, d, nn, j]) =>
            j > i &&
            nn &&
            nn !== n &&
            Math.abs(mx * dx + my * dy - d / 2) < 0.00001,
        );
        if (t) {
          g.edges.push({
            from: s,
            to: registrations[t[4]],
            coordinates: [
              Math.round((x + a[0]) * 100) / 100,
              Math.round((y + a[1]) * 100) / 100,
              Math.round((x + b[0]) * 100) / 100,
              Math.round((y + b[1]) * 100) / 100,
            ],
          });
        }
      }
    }
    for (const n of neighborhoods) {
      const list = registrations.filter(
        (s) => s.neighborhood === n && !(s.flags & EXCLUDED_FROM_PAINT),
      );
      if (!list.length) continue;
      const x = list.reduce((v, s) => v + s.x, 0) / list.length,
        y = list.reduce((v, s) => v + s.y, 0) / list.length;
      const p = list.reduce((a, b) =>
        Math.hypot(a.x - x, a.y - y) < Math.hypot(b.x - x, b.y - y) ? a : b,
      );
      g.labels[n] = p.position;
    }
    neiCount += neighborhoods.size;
    paintedNeighborhoodCount += colorsUsed.size;
    g.ring = g.ring.map((p) => p.map((x) => Math.round(x * 100) / 100));
    g.neis = [...neighborhoods].sort((a, b) => a - b);
    boundaries[g.name] = boundaries[g.name].map((p) =>
      p.map((r) => r.map((p) => p.map((x) => Math.round(x * 100) / 100))),
    );
    g.polygons = boundaries[g.name];
    const points = g.polygons.flat(2),
      xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    g.box = [
      Math.min(...xs),
      Math.max(...ys),
      Math.max(...xs),
      Math.min(...ys),
    ];
  }
  const stats = {
    villages: Object.keys(groups).length,
    neiCount,
    paintN: paintedNeighborhoodCount,
    records: rows.length,
    coords: locations.size,
    valid,
    out: outsidePositions.size,
    mis: differentNearestCount,
    ties: ambiguity,
    conflicts: [...locations.values()].filter((s) => s.size > 1).length,
    alias: aliasesWithCounts.reduce(
      (total, alias) => total + alias.actualCount,
      0,
    ),
  };
  // The legacy adapter alone exposes positional rows and index references.
  const legacyGroups = Object.values(groups).map((g) => {
    const indices = new Map(
      g.registrations.map((registration, i) => [registration, i]),
    );
    return {
      name: g.name,
      ring: g.ring,
      sites: g.registrations.map((r) => [
        r.x,
        r.y,
        r.neighborhood,
        r.flags,
        r.addresses,
        r.nearest === null ? null : indices.get(r.nearest),
      ]),
      cells: g.registrations
        .filter((r) => r.cell)
        .map((r) => [indices.get(r), r.cell]),
      edges: g.edges.map((edge) => [
        edge.from.neighborhood,
        edge.to.neighborhood,
        ...edge.coordinates,
      ]),
      labels: Object.fromEntries(
        Object.entries(g.labels).map(([n, position]) => [
          n,
          position.split('_').map(Number),
        ]),
      ),
      neis: g.neis,
      box: g.box,
    };
  });
  return {
    cityData: { groups: legacyGroups, stats },
    groups: Object.values(groups),
    stats,
    aliases: aliasesWithCounts,
  };
}
module.exports = { compute };
