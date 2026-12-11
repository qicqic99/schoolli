const degrees = require('../projection.cjs');
const { normalizeAddress, coordinateText } = require('./input.cjs');
function compute(input) {
  const rows = [...input.addresses].sort(
    (a, b) =>
      (a.sourceRow ?? 0) - (b.sourceRow ?? 0) ||
      JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'),
  );
  const raw = rows.map((r) => [
    r.countyCode,
    r.regionCode,
    r.village,
    r.neighborhood,
    r.street,
    r.locality,
    r.lane,
    r.alley,
    r.number,
    r.x,
    r.y,
  ]);
  const rings = Object.fromEntries(
    input.villages.map((v) => [
      v.name,
      v.geometry.type === 'Polygon'
        ? [v.geometry.coordinates]
        : v.geometry.coordinates,
    ]),
  );
  const aliases = new Map(input.config.aliases.map((a) => [a.from, a]));
  const boundaries = {},
    sitePositions = new Map(),
    edgeSites = {},
    labelPositions = {};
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
          sites: [],
          cells: [],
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
  const norm = normalizeAddress;
  let alias = 0;
  const loc = new Map(),
    siteByGroup = new Map();
  for (const r of raw) {
    let name = r[2],
      n = Number(r[3].normalize('NFKC')),
      x = Number(coordinateText(r[9])),
      y = Number(coordinateText(r[10]));
    if (aliases.has(name)) {
      name = aliases.get(name).to;
      alias++;
    }
    const k = coordinateText(r[9]) + '_' + coordinateText(r[10]),
      kn = name + ':' + n + ':' + k;
    if (!loc.has(k)) loc.set(k, new Set());
    loc.get(k).add(name + ':' + n);
    let s = siteByGroup.get(kn);
    if (!s) {
      s = [x, y, n, 0, [], null];
      siteByGroup.set(kn, s);
      groups[name].sites.push(s);
      sitePositions.set(s, k);
    }
    s[4].push(norm(r.slice(4, 9).join('')));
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
    outs = new Set(),
    mis = 0,
    ambiguity = 0,
    neiCount = 0,
    paintN = 0;
  for (const g of Object.values(groups)) {
    const ss = g.sites,
      bins = new Map(),
      nk = new Set();
    const colorsUsed = new Set();
    edgeSites[g.name] = [];
    labelPositions[g.name] = {};
    for (const [i, s] of ss.entries()) {
      const [x, y, n] = s,
        k = sitePositions.get(s),
        bin = Math.floor(x / 100) + ',' + Math.floor(y / 100);
      nk.add(n);
      if (!inVillage(x, y, g.name)) {
        s[3] |= 1;
        outs.add(k);
      }
      if (loc.get(k).size > 1) s[3] |= 2;
      if (!bins.has(bin)) bins.set(bin, []);
      bins.get(bin).push(i);
    }
    for (const [i, s] of ss.entries()) {
      const [x, y, n] = s,
        near = [];
      const bx = Math.floor(x / 100),
        by = Math.floor(y / 100);
      let best = Infinity,
        nearest = -1,
        tie = false;
      function inspect(j) {
        if (i === j) return;
        const t = ss[j],
          dx = t[0] - x,
          dy = t[1] - y,
          d = dx * dx + dy * dy;
        if (!(t[3] & 2)) {
          if (d < best - 1e-7) {
            best = d;
            nearest = j;
            tie = false;
          } else if (Math.abs(d - best) < 1e-7 && t[2] !== ss[nearest][2])
            tie = true;
        }
        if (d <= 10000 && !(t[3] & 1) && d > 0)
          near.push([dx, dy, d, t[3] & 2 ? 0 : t[2], j]);
      }
      for (const du of [-1, 0, 1])
        for (const dv of [-1, 0, 1])
          for (const j of bins.get(bx + du + ',' + (by + dv)) || []) inspect(j);
      if (best >= 10000) {
        best = Infinity;
        nearest = -1;
        tie = false;
        for (let j = 0; j < ss.length; j++) {
          if (j === i || ss[j][3] & 2) continue;
          const t = ss[j],
            d = (x - t[0]) ** 2 + (y - t[1]) ** 2;
          if (d < best - 1e-7) {
            best = d;
            nearest = j;
            tie = false;
          } else if (Math.abs(d - best) < 1e-7 && t[2] !== ss[nearest][2])
            tie = true;
        }
      }
      if (!(s[3] & 2) && nearest >= 0) {
        if (tie) {
          s[3] |= 8;
          ambiguity++;
        } else if (ss[nearest][2] !== n) {
          s[3] |= 4;
          s[5] = nearest;
          mis++;
        }
      }
      if (s[3] & 3) continue;
      valid++;
      colorsUsed.add(n);
      near.sort((a, b) => a[2] - b[2]);
      let poly = disk;
      for (const [dx, dy, d] of near) poly = cut(poly, dx, dy, d / 2);
      const compact = poly.flatMap(([a, b]) => [
        Math.round(a * 100),
        Math.round(b * 100),
      ]);
      g.cells.push([i, compact]);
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
          edgeSites[g.name].push([i, t[4]]);
          g.edges.push([
            n,
            t[3],
            Math.round((x + a[0]) * 100) / 100,
            Math.round((y + a[1]) * 100) / 100,
            Math.round((x + b[0]) * 100) / 100,
            Math.round((y + b[1]) * 100) / 100,
          ]);
        }
      }
    }
    for (const n of nk) {
      const list = ss.filter((s) => s[2] === n && !(s[3] & 3));
      if (!list.length) continue;
      const x = list.reduce((v, s) => v + s[0], 0) / list.length,
        y = list.reduce((v, s) => v + s[1], 0) / list.length;
      const p = list.reduce((a, b) =>
        Math.hypot(a[0] - x, a[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? a : b,
      );
      g.labels[n] = p.slice(0, 2);
      labelPositions[g.name][n] = sitePositions.get(p);
    }
    neiCount += nk.size;
    paintN += colorsUsed.size;
    g.ring = g.ring.map((p) => p.map((x) => Math.round(x * 100) / 100));
    g.neis = [...nk].sort((a, b) => a - b);
    boundaries[g.name] = boundaries[g.name].map((p) =>
      p.map((r) => r.map((p) => p.map((x) => Math.round(x * 100) / 100))),
    );
    const points = boundaries[g.name].flat(2),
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
    paintN,
    records: raw.length,
    coords: loc.size,
    valid,
    out: outs.size,
    mis,
    ties: ambiguity,
    conflicts: [...loc.values()].filter((s) => s.size > 1).length,
    alias,
  };
  return {
    cityData: { groups: Object.values(groups), stats },
    boundaries,
    rows,
    sitePositions,
    edgeSites,
    labelPositions,
  };
}
module.exports = { compute };
