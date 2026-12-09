const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { buildingKey, contains, prepare, split } = require('../scripts/boundary-experiment/data.cjs');
const { cell, train, estimate } = require('../scripts/boundary-experiment/models.cjs');
const { equalCoverage, tally, quality } = require('../scripts/boundary-experiment/evaluate.cjs');

function location(x, y, ...buildings) {
  return { key: x + ',' + y, x, y, buildings };
}

function syntheticModel(entries) {
  const observations = entries.map(([x, y, neighborhood, registeredInside = true]) =>
    ({ location: location(x, y), neighborhood, registeredInside, village: 'village' }));
  return {
    villages: [{ name: 'village', displayRing: [[-200, -200], [200, -200], [200, 200], [-200, 200]] }],
    observations,
  };
}

test('whole grid cells follow linked buildings and locations, independent of input order', () => {
  const address = ['10009', '1000901', '四維里', '8', '太平路', '', '３巷', '', '１２之３號'];
  const floor = address.with(2, '中和里').with(8, '12之3號二樓之5');
  const building = buildingKey(address);
  assert.equal(building, buildingKey(floor));
  assert.notEqual(building, buildingKey(address.with(8, '12號')));
  const config = { origin: [0, 0], gridMeters: 200, foldCount: 5 };
  const locations = [
    location(0, 0, building), location(201, 0, building, 'another'),
    location(0, 10, 'unrelated'), location(401, 0, 'another'),
  ];
  const first = split(locations, config);
  const second = split(locations.toReversed(), config);
  assert.deepEqual(first, second);
  assert.equal(new Set(first.assignments.values()).size, 1);
  assert.equal(new Set(Object.values(first.cells).map(row => row.group)).size, 1);
});

test('all actual building keys and coordinates stay within a fold for both offsets', () => {
  const raw = require('../data/addresses.json');
  const data = prepare(raw, require('../data/villages.json'));
  for (const origin of [[200000, 2610000], [200100, 2610100]]) {
    const { assignments } = split(data.locations, { origin, gridMeters: 200, foldCount: 5 });
    const buildings = new Map();
    for (const row of raw) {
      const key = +row[9] + ',' + +row[10];
      const fold = assignments.get(key), building = buildingKey(row);
      assert(Number.isInteger(fold));
      if (!buildings.has(building)) buildings.set(building, fold);
      assert.equal(fold, buildings.get(building));
    }
    assert.equal(new Set(assignments.values()).size, 5);
  }
});

test('unanswered risk and empty coverage use null, matched coverage uses identical counts', () => {
  const row = { expected: 1, A: { neighborhood: 1, distance: 2 }, B: { neighborhood: 2, share: 0.6 }, x: 0, y: 0 };
  assert.deepEqual(tally([], () => null),
    { total: 0, correct: 0, wrong: 0, rejected: 0, coverage: null, errorRisk: null });
  assert.deepEqual(tally([row], () => null),
    { total: 1, correct: 0, wrong: 0, rejected: 1, coverage: 0, errorRisk: null });
  const matched = equalCoverage([row]).points.at(-1);
  assert.equal(matched.A.coverage, matched.B.coverage);
  assert.equal(matched.A.correct, 1);
  assert.equal(matched.B.wrong, 1);
});

test('holdout removes all labels at a location before training and conflicts are trained afresh', () => {
  const data = syntheticModel([[0, 0, 1], [5, 0, 2], [5, 0, 3, false]]);
  const full = train(data).get('village');
  assert.equal(estimate(full, 5, 0).A, null);
  const heldOut = train(data, key => key === '5,0').get('village');
  assert.equal(estimate(heldOut, 5, 0).A.neighborhood, 1);
  assert.deepEqual([...heldOut.counts.keys()], [1]);
  data.observations.pop();
  data.observations[1].location.labels = new Set([2, 3]);
  assert.equal(estimate(train(data).get('village'), 5, 0).A.neighborhood, 2);
});

test('rounded 40-gons handle edge, equidistance, conflict masks and village clipping', () => {
  const isolated = train(syntheticModel([[0, 0, 1]])).get('village');
  const direction = r => [r * Math.cos(Math.PI / 40), r * Math.sin(Math.PI / 40)];
  assert.equal(estimate(isolated, ...direction(49.82)).A.neighborhood, 1);
  assert.equal(estimate(isolated, ...direction(49.97)).A, null);
  assert.equal(estimate(isolated, 50.01, 0).A, null);
  const tie = train(syntheticModel([[-10, 0, 1], [10, 0, 2]])).get('village');
  assert.equal(estimate(tie, -0.01, 0).A.neighborhood, 1);
  assert.equal(estimate(tie, 0, 0).A.neighborhood, 2);
  const conflict = train(syntheticModel([[-10, 0, 1], [10, 0, 2], [10, 0, 3]])).get('village');
  assert.equal(estimate(conflict, 0, 0).A, null);
  assert.equal(estimate(conflict, 0, 0).B, null);
  const edge = train(syntheticModel([[199, 0, 1]])).get('village');
  assert.equal(estimate(edge, 201, 0).A, null);
});

test('multi-point support can preserve a nearby minority, and refuses unsupported winners', () => {
  const nearbyMinority = train(syntheticModel([
    [-2, 0, 1], [0, -2, 1], [0, 33, 2], [0, 38, 2], [0, 44, 2],
  ])).get('village');
  assert.equal(estimate(nearbyMinority, 0, 0).B.neighborhood, 1);
  const singleton = train(syntheticModel([[0, 1, 1], [40, 1, 2], [45, 1, 2]])).get('village');
  assert.equal(estimate(singleton, 0, 0).B, null);
});

test('every reconstructed A cell and mask agrees with an independent production build', () => {
  const script = path.resolve(__dirname, '../scripts/build-data.cjs');
  const productionRequire = createRequire(script);
  let actual;
  vm.runInNewContext(fs.readFileSync(script, 'utf8'), {
    require: id => id === 'node:fs' ? {
      mkdirSync: () => {},
      writeFileSync: (file, content) => {
        assert.equal(file, '.build/city-data.json');
        actual = JSON.parse(content);
      },
    } : productionRequire(id),
    console: { log: () => {} },
  }, { filename: script });
  const data = prepare(require('../data/addresses.json'), require('../data/villages.json'));
  const models = train(data), report = quality(data, models);
  assert.equal(report.coordinates, actual.stats.coords);
  assert.equal(report.outside, actual.stats.out);
  assert.equal(report.conflicting, actual.stats.conflicts);
  assert.equal(report.noSeed.length, actual.stats.neiCount - actual.stats.paintN);
  for (const group of actual.groups) {
    const model = models.get(group.name);
    assert.deepEqual(model.ring, group.ring);
    const points = [...model.bins.values()].flat();
    assert.equal(points.filter(point => !point.conflict).length, group.cells.length, group.name);
    const byKey = new Map(points.map(point => [[point.x, point.y, point.neighborhood].join(','), point]));
    for (const [x, y, neighborhood, flags] of group.sites) {
      const point = byKey.get([x, y, neighborhood].join(','));
      assert.equal(Boolean(point), !(flags & 1));
      if (point) assert.equal(point.conflict, Boolean(flags & 2));
    }
    for (const [index, compact] of group.cells) {
      const [x, y, neighborhood] = group.sites[index];
      const computed = cell(model, byKey.get([x, y, neighborhood].join(',')));
      // Serialization in production can erase the sign of rounded zero.
      assert.equal(JSON.stringify(computed), JSON.stringify(compact));
    }
    const reference = (x, y) => {
      if (!contains(x, y, group.ring)) return null;
      for (const [index, compact] of group.cells) {
        const [cx, cy, neighborhood] = group.sites[index];
        if (Math.abs(x - cx) > 50 || Math.abs(y - cy) > 50) continue;
        const ring = [];
        for (let i = 0; i < compact.length; i += 2) {
          ring.push([cx + compact[i] / 100, cy + compact[i + 1] / 100]);
        }
        if (contains(x, y, ring)) return neighborhood;
      }
      return null;
    };
    for (const [index] of group.cells.filter((_, i) => i % 40 === 0)) {
      const [x, y] = group.sites[index];
      for (const [dx, dy] of [[0, 0], [12.5, -8], [49.86, 3.92], [-34, 35]]) {
        assert.equal(estimate(model, x + dx, y + dy).A?.neighborhood ?? null, reference(x + dx, y + dy));
      }
    }
  }
});
