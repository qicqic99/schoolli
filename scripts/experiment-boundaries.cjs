const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepare } = require('./boundary-experiment/data.cjs');
const { train, RADIUS, SIDES, NEIGHBORS, MIN_SUPPORT, DISTANCE_OFFSET, TIE_TOLERANCE } =
  require('./boundary-experiment/models.cjs');
const { evaluate, quality, PRIMARY_SHARE, SMALL_NEIGHBORHOOD } = require('./boundary-experiment/evaluate.cjs');

const configurations = [
  { gridMeters: 200, origin: [200000, 2610000], foldCount: 5, bufferMeters: 0 },
  { gridMeters: 200, origin: [200100, 2610100], foldCount: 5, bufferMeters: 0 },
];
const root = path.join(__dirname, '..');
const output = path.resolve(process.argv[2] || path.join(root, 'experiments/results'));
const inputs = Object.fromEntries(['addresses', 'villages'].map(name => {
  const file = 'data/' + name + '.json';
  const buffer = fs.readFileSync(path.join(root, file));
  return [name, { path: file, sha256: createHash('sha256').update(buffer).digest('hex'), data: JSON.parse(buffer) }];
}));
const data = prepare(inputs.addresses.data, inputs.villages.data);
const inputQuality = quality(data, train(data));
const results = configurations.map(config => evaluate(data, config, inputQuality));

fs.mkdirSync(output, { recursive: true });
const payload = {
  version: 1,
  inputs: {
    addresses: { path: inputs.addresses.path, sha256: inputs.addresses.sha256, version: '115/09/01 01',
      records: inputs.addresses.data.length },
    villages: { path: inputs.villages.path, sha256: inputs.villages.sha256, version: 'VILLAGE_NLSC_1151126',
      count: data.villages.length },
  },
  coordinateSystem: 'TWD97 / TM2 zone 121 (EPSG:3826)',
  model: {
    A: { radiusMeters: RADIUS, sides: SIDES, cellPrecisionMeters: 0.01 },
    B: { radiusMeters: RADIUS, neighbors: NEIGHBORS, minimumWinnerSupport: MIN_SUPPORT,
      weight: '1 / (distanceOffsetMeters + distanceMeters)', distanceOffsetMeters: DISTANCE_OFFSET,
      distanceTieToleranceSquaredMeters: TIE_TOLERANCE, minimumWinnerShare: PRIMARY_SHARE },
  },
  smallNeighborhoodMinimumSeeds: 1,
  smallNeighborhoodMaximumSeeds: SMALL_NEIGHBORHOOD,
  inputQuality,
  results,
};
const percent = value => value === null ? '—' : (value * 100).toFixed(2) + '%';
const summary = [
  '# 斗六市鄰別推估的空間留出結果',
  '',
  '以兩組原點各做五折比較。每個位置在同一組中只測一次。錯判風險為錯判數除以給出鄰別的位置數。',
  '',
  '| TM2 網格原點 | 方法 | 分母 | 正確 | 錯誤 | 留白 | 覆蓋率 | 錯判風險 |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
];
for (const { config, totals, smallNeighborhoods } of results) {
  for (const [label, rows] of [['全市', totals], ['小鄰', smallNeighborhoods.totals]]) {
    for (const [method, row] of Object.entries(rows)) {
      summary.push('| ' + config.origin.join(', ') + ' | ' + method + ' ' + label + ' | ' +
        [row.total, row.correct, row.wrong, row.rejected, percent(row.coverage), percent(row.errorRisk)].join(' | ') + ' |');
    }
  }
}
summary.push('', '## 分數排名後的相同覆蓋診斷', '',
  '按 A 色塊種子距離由近到遠、B 首名權重占比由高到低各取同樣筆數。同分依固定種子的座標雜湊排序。這是增加排名拒判後的診斷，表內只列實際計數。',
  '',
  '| TM2 網格原點 | 兩法各判定筆數 | 覆蓋率 | A 錯判數 | B 錯判數 | A 錯判風險 | B 錯判風險 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const { config, curves } of results) {
  for (const { count, BPrimaryCoverage, A, B } of curves.equalCoverage.points) {
    summary.push('| ' + config.origin.join(', ') + ' | ' + [BPrimaryCoverage ? count + '（B 主門檻）' : count, percent(A.coverage), A.wrong, B.wrong,
      percent(A.errorRisk), percent(B.errorRisk)].join(' | ') + ' |');
  }
}
for (const { config, curves } of results) {
  summary.push('', '原點 ' + config.origin.join(', ') + ' 的最高共同覆蓋率為 ' +
    percent(curves.equalCoverage.maximumSharedCoverage) + '。A 原生覆蓋率' +
    (curves.equalCoverage.AFullCoverageComparable ? '可納入' : '高於') + '此比較範圍。');
}
summary.push('', '## 資料品質', '',
  '全市 ' + inputQuality.coordinates + ' 個位置中，登記里界外 ' + inputQuality.outside +
  ' 個，同點多個登記 ' + inputQuality.conflicting + ' 個，兩項重疊 ' + inputQuality.both +
  ' 個。主評分保留 ' + inputQuality.eligible + ' 個有唯一登記且位於登記里界內的位置。',
  '以顯示使用的公分量化里界查詢，全體位置中有 ' + inputQuality.noGeometricVillage + ' 個未落入任何里、' +
  inputQuality.overlappingVillages + ' 個同時落入多里。符合主評分條件的此類位置以留白計入。',
  '',
  '| 無種子鄰 | 不重複位置 | 界外位置 | 衝突位置 |',
  '| --- | ---: | ---: | ---: |');
for (const row of inputQuality.noSeed) {
  summary.push('| ' + row.village + ' ' + row.neighborhood + ' 鄰 | ' +
    [row.locations, row.outside, row.conflicts].join(' | ') + ' |');
}
summary.push('', '逐折、逐里、逐鄰、小鄰等權平均與門檻曲線見同目錄的 `boundary-experiment.json`。', '');
fs.writeFileSync(path.join(output, 'boundary-experiment.json'), JSON.stringify(payload) + '\n');
fs.writeFileSync(path.join(output, 'boundary-experiment.md'), summary.join('\n'));
console.log(summary.join('\n'));
