const assert = require('node:assert/strict');
const { split, stableHash } = require('./data.cjs');
const { train, estimate } = require('./models.cjs');

const BASELINE_RADII = [10, 20, 30, 40, 50];
const VOTE_SHARES = [0, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.9, 1];
const PRIMARY_SHARE = 0.6;
const SMALL_NEIGHBORHOOD = 10;

function tally(trials, predict) {
  let correct = 0, wrong = 0, rejected = 0;
  for (const trial of trials) {
    const guess = predict(trial);
    if (guess == null) rejected++;
    else if (trial.expected === guess) correct++;
    else wrong++;
  }
  const answered = correct + wrong;
  return {
    total: trials.length, correct, wrong, rejected,
    coverage: trials.length ? answered / trials.length : null,
    errorRisk: answered ? wrong / answered : null,
  };
}

function predictions(trials) {
  return {
    A: tally(trials, trial => trial.A?.neighborhood),
    B: tally(trials, trial => trial.B?.share >= PRIMARY_SHARE ? trial.B.neighborhood : null),
  };
}

function grouped(trials, key, allKeys = []) {
  const groups = new Map(allKeys.map(value => [value, []]));
  for (const trial of trials) {
    const value = key(trial);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(trial);
  }
  return Object.fromEntries([...groups].map(([value, subset]) => [value, predictions(subset)]));
}

function quality(data, fullModels) {
  const labels = new Map();
  for (const { village, neighborhood, label, registeredInside, location } of data.observations) {
    if (!labels.has(label)) labels.set(label, { village, neighborhood, locations: 0, outside: 0, conflicts: 0, seeds: 0 });
    const row = labels.get(label);
    row.locations++;
    if (!registeredInside) row.outside++;
    if (location.labels.size > 1) row.conflicts++;
    row.seeds = fullModels.get(village).counts.get(neighborhood) || 0;
  }
  const conflict = location => location.labels.size > 1;
  const outside = location => [...location.labels.values()].some(observation => !observation.registeredInside);
  const locations = data.locations;
  const outsideCount = locations.filter(outside).length;
  const conflictCount = locations.filter(conflict).length;
  const both = locations.filter(location => conflict(location) && outside(location)).length;
  return {
    coordinates: locations.length, outside: outsideCount, conflicting: conflictCount, both,
    noGeometricVillage: locations.filter(location => !location.villages.length).length,
    overlappingVillages: locations.filter(location => location.villages.length > 1).length,
    eligible: locations.length - outsideCount - conflictCount + both,
    neighborhoods: labels.size,
    noSeed: [...labels.values()].filter(row => row.seeds === 0),
    byNeighborhood: Object.fromEntries(labels),
  };
}

function equalCoverage(trials) {
  // Rank by each score, then an independent, fixed coordinate hash for ties.
  // Compare observed counts at identical coverage without interpolating risks.
  const order = (left, right) => left.scoreTieOrder - right.scoreTieOrder || left.x - right.x || left.y - right.y;
  const baseline = trials.filter(t => t.A).sort((a, b) => a.A.distance - b.A.distance || order(a, b));
  const vote = trials.filter(t => t.B).sort((a, b) => b.B.share - a.B.share || order(a, b));
  const max = Math.min(baseline.length, vote.length);
  const BPrimaryCount = vote.filter(trial => trial.B.share >= PRIMARY_SHARE).length;
  const targets = [...new Set([0, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45]
    .map(rate => Math.floor(trials.length * rate)).concat([BPrimaryCount, max])
    .filter(count => count <= max))].sort((a, b) => a - b);
  return {
    maximumSharedCoverage: trials.length ? max / trials.length : null,
    AFullCoverageComparable: baseline.length <= vote.length,
    points: targets.map(count => {
      const a = new Set(baseline.slice(0, count)), b = new Set(vote.slice(0, count));
      return { count, BPrimaryCoverage: count === BPrimaryCount,
        A: tally(trials, trial => a.has(trial) ? trial.A.neighborhood : null),
        B: tally(trials, trial => b.has(trial) ? trial.B.neighborhood : null),
      };
    }),
  };
}

function nearBoundary(location, model, tolerance) {
  if (!model) return false;
  const { x, y } = location, ring = model.ring;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[j], [c, d] = ring[i];
    if (x < Math.min(a, c) - tolerance || x > Math.max(a, c) + tolerance ||
        y < Math.min(b, d) - tolerance || y > Math.max(b, d) + tolerance) continue;
    const dx = c - a, dy = d - b, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / length2)) : 0;
    if ((x - a - t * dx) ** 2 + (y - b - t * dy) ** 2 <= tolerance ** 2) return true;
  }
  return false;
}

function evaluate(data, config, inputQuality) {
  const { assignments, cells } = split(data.locations, config);
  const trials = [], folds = [];
  for (let fold = 0; fold < config.foldCount; fold++) {
    const heldOut = key => assignments.get(key) === fold;
    const models = train(data, heldOut);
    const foldTrials = [];
    const foldLocations = data.locations.filter(({ key }) => heldOut(key));
    assert(foldLocations.length > 0, 'Every fold must have test locations');
    for (const location of foldLocations) {
      if (location.labels.size !== 1) continue;
      const [truth] = location.labels.values();
      if (!truth.registeredInside) continue;
      const model = location.villages.length === 1 ? models.get(location.villages[0]) : undefined;
      const result = estimate(model, location.x, location.y);
      // A neighborhood number is unique only within its village.
      if (location.villages[0] !== truth.village) {
        if (result.A) result.A.neighborhood = 'other village';
        if (result.B) result.B.neighborhood = 'other village';
      }
      foldTrials.push({
        ...result, expected: truth.neighborhood, village: truth.village, label: truth.label,
        x: location.x, y: location.y, scoreTieOrder: stableHash('coverage-v1/' + location.key),
        trainingCount: models.get(truth.village).counts.get(truth.neighborhood) || 0,
        nearBoundary: nearBoundary(location, model, 25),
        geographicStatus: location.villages.length === 1
          ? location.villages[0] === truth.village ? 'registered village' : 'different village'
          : location.villages.length ? 'overlap' : 'none',
      });
    }
    folds.push({
      fold, heldOutCoordinates: foldLocations.length,
      heldOutGridCells: Object.values(cells).filter(cell => cell.fold === fold).length,
      heldOutGridGroups: new Set(Object.values(cells).filter(cell => cell.fold === fold).map(cell => cell.group)).size,
      trainingCounts: Object.fromEntries(Object.entries(inputQuality.byNeighborhood).map(([label, { village, neighborhood }]) =>
        [label, models.get(village).counts.get(neighborhood) || 0])),
      byNeighborhood: grouped(foldTrials, trial => trial.label),
      ...predictions(foldTrials),
    });
    trials.push(...foldTrials);
  }
  assert.equal(trials.length, inputQuality.eligible);
  const labels = Object.keys(inputQuality.byNeighborhood);
  const smallLabels = labels.filter(label => {
    const seeds = inputQuality.byNeighborhood[label].seeds;
    return seeds > 0 && seeds <= SMALL_NEIGHBORHOOD;
  });
  const smallLabelSet = new Set(smallLabels);
  const small = trials.filter(trial => smallLabelSet.has(trial.label));
  const bySmallNeighborhood = grouped(small, trial => trial.label, smallLabels);
  const smallMean = Object.fromEntries(['A', 'B'].map(method => {
    const values = Object.values(bySmallNeighborhood).map(row => row[method]);
    return [method, Object.fromEntries(['coverage', 'errorRisk'].map(metric => {
      const defined = values.map(row => row[metric]).filter(value => value !== null);
      return [metric, { neighborhoods: defined.length,
        mean: defined.length ? defined.reduce((sum, value) => sum + value, 0) / defined.length : null }];
    }))];
  }));
  return {
    config, cells, folds, totals: predictions(trials),
    byVillage: grouped(trials, trial => trial.village, data.villages.map(v => v.name)),
    byNeighborhood: grouped(trials, trial => trial.label, labels),
    smallNeighborhoods: { totals: predictions(small), equalWeighted: smallMean, byNeighborhood: bySmallNeighborhood },
    byTrainingSupport: grouped(trials, trial => trial.trainingCount ? 'has training seeds' : 'no training seeds'),
    byDensity50m: grouped(trials, trial => trial.density === 0 ? '0' : trial.density < 7 ? '1–6' : '7+'),
    byNearestTrainingDistance: grouped(trials, trial => trial.nearest === null ? 'no site within 50m' :
      trial.nearest <= 10 ? '0–10m' : trial.nearest <= 25 ? '>10–25m' : '>25–50m'),
    byGeographicStatus: grouped(trials, trial => trial.geographicStatus),
    byVillageBoundaryDistance: grouped(trials, trial => trial.nearBoundary ? 'within 25m' : 'farther or undetermined'),
    curves: {
      A: BASELINE_RADII.map(radius => ({
        radius, ...tally(trials, t => t.A?.distance <= radius ? t.A.neighborhood : null),
      })).concat([{ radius: null, ...predictions(trials).A }]),
      B: VOTE_SHARES.map(share => ({
        share, ...tally(trials, t => t.B?.share >= share ? t.B.neighborhood : null),
      })),
      equalCoverage: equalCoverage(trials),
    },
  };
}

module.exports = { evaluate, quality, tally, equalCoverage, PRIMARY_SHARE, SMALL_NEIGHBORHOOD };
