const assert = require('node:assert/strict');
const degrees = require('../projection.cjs');

function project([lon, lat]) {
  let x = 204500, y = 2623000;
  for (let i = 0; i < 3; i++) {
    const a = degrees(x, y), b = degrees(x + 1, y), c = degrees(x, y + 1);
    const dx = b[0] - a[0], dy = b[1] - a[1], ex = c[0] - a[0], ey = c[1] - a[1];
    const det = dx * ey - ex * dy, u = lon - a[0], v = lat - a[1];
    x += (u * ey - v * ex) / det;
    y += (v * dx - u * dy) / det;
  }
  return [x, y];
}

function contains(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[j], [c, d] = ring[i];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside;
}

function buildingKey(row) {
  const address = row.slice(4, 9).join('').normalize('NFKC')
    .replaceAll('G-', '巷').replaceAll('H-', '弄').replaceAll('I-', '號')
    .replace('路ㄧ段', '路一段').replace(/\s/g, '');
  // Keep the street, alley and complete house number, including pre-號 subnumbers.
  // Units and floors after 號 share the building key.
  return JSON.stringify([row[0], row[1], address.replace(/號.*$/, '號')]);
}

function prepare(raw, rings) {
  const villages = Object.entries(rings).map(([name, parts]) => {
    assert.equal(parts.length, 1, name);
    const ring = parts[0].map(project);
    const displayRing = ring.map(point => point.map(value => Math.round(value * 100) / 100));
    return {
      name, ring, displayRing,
      bounds: [Math.min(...displayRing.map(p => p[0])), Math.min(...displayRing.map(p => p[1])),
        Math.max(...displayRing.map(p => p[0])), Math.max(...displayRing.map(p => p[1]))],
    };
  });
  const villageByName = new Map(villages.map(village => [village.name, village]));
  const locations = new Map();
  const observations = [];
  for (const row of raw) {
    const village = row[2] === '崙?里' ? '崙峯里' : row[2];
    const neighborhood = Number(row[3]), x = Number(row[9]), y = Number(row[10]);
    assert(villageByName.has(village) && Number.isFinite(x) && Number.isFinite(y) && neighborhood);
    const key = x + ',' + y;
    if (!locations.has(key)) locations.set(key, { key, x, y, labels: new Map(), buildings: new Set() });
    const location = locations.get(key);
    location.buildings.add(buildingKey(row));
    const label = village + ':' + neighborhood;
    if (!location.labels.has(label)) {
      const registeredInside = contains(x, y, villageByName.get(village).ring);
      if (row[2] === '崙?里') assert(registeredInside);
      const observation = { village, neighborhood, label, location, registeredInside };
      location.labels.set(label, observation);
      observations.push(observation);
    }
  }
  for (const location of locations.values()) {
    const { x, y } = location;
    location.villages = villages.filter(({ bounds: [left, bottom, right, top], displayRing }) =>
      x >= left && x <= right && y >= bottom && y <= top && contains(x, y, displayRing)).map(v => v.name);
  }
  return { villages, observations, locations: [...locations.values()] };
}

function stableHash(key) {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

// Union complete grid cells when one building has coordinates in more than one cell.
function split(locations, { origin, gridMeters, foldCount }) {
  const parents = new Map(), byBuilding = new Map(), byLocation = new Map();
  function root(key) {
    let current = key;
    while (parents.get(current) !== current) current = parents.get(current);
    while (parents.get(key) !== current) {
      const parent = parents.get(key);
      parents.set(key, current);
      key = parent;
    }
    return current;
  }
  for (const location of locations) {
    const cell = [Math.floor((location.x - origin[0]) / gridMeters),
      Math.floor((location.y - origin[1]) / gridMeters)].join(',');
    if (!parents.has(cell)) parents.set(cell, cell);
    byLocation.set(location.key, cell);
    for (const building of location.buildings) {
      if (!byBuilding.has(building)) byBuilding.set(building, cell);
      const a = root(cell), b = root(byBuilding.get(building));
      if (a < b) parents.set(b, a);
      if (b < a) parents.set(a, b);
    }
  }
  const cells = {};
  for (const cell of [...parents.keys()].sort()) {
    const group = root(cell);
    cells[cell] = { group, fold: stableHash(group) % foldCount, locations: 0 };
  }
  for (const cell of byLocation.values()) cells[cell].locations++;
  return { cells, assignments: new Map([...byLocation].map(([key, cell]) => [key, cells[cell].fold])) };
}

module.exports = { contains, prepare, split, buildingKey, stableHash };
