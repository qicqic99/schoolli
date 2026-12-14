const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { loadInput } = require('../scripts/region-builder/input.cjs');
const { applySourceExceptions } = require('../scripts/region-builder/source-exceptions.cjs');

const root = process.env.CHIAYI_COUNTY_DATA_ROOT || path.resolve(__dirname, '../data');
const counts = [
  ['太保市', 18, 279, 18008], ['朴子市', 27, 435, 19329], ['布袋鎮', 23, 375, 9462],
  ['大林鎮', 21, 317, 14179], ['民雄鄉', 29, 530, 33032], ['溪口鄉', 14, 205, 4614],
  ['新港鄉', 23, 380, 10506], ['六腳鄉', 25, 327, 7105], ['東石鄉', 23, 357, 7667],
  ['義竹鄉', 22, 311, 6504], ['鹿草鄉', 15, 255, 5053], ['水上鄉', 26, 392, 20520],
  ['中埔鄉', 22, 374, 15796], ['竹崎鄉', 24, 407, 12095], ['梅山鄉', 18, 215, 6688],
  ['番路鄉', 11, 115, 4935], ['大埔鄉', 5, 49, 1186], ['阿里山鄉', 12, 78, 2016],
];

test('嘉義縣原始列連續、十一欄全保留，例外只在判讀時排除', () => {
  const rows = new Set();
  const fields = 'countyCode regionCode village neighborhood street locality lane alley number x y'.split(' ');
  for (const [i, [name, villages, units, records]] of counts.entries()) {
    const code = String(10010010 + i * 10);
    const dir = path.join(root, 'regions', code);
    const raw = loadInput(path.join(dir, 'input.json.gz'));
    const { sources, ...config } = JSON.parse(fs.readFileSync(path.join(dir, 'config.json')));
    assert.deepEqual(raw.config, config);
    assert.equal(config.region.name, name);
    assert.equal(config.coordinateReferenceSystem, 'EPSG:3826');
    assert.equal(raw.sources.addresses.sha256, '2b285d63c1470daab96adcf01a3e05b77076565ecaf11ff32755269728de7354');
    assert.equal(sources.addresses.sha256, raw.sources.addresses.sha256);
    for (const row of raw.addresses) {
      assert.equal(row.countyCode, '10010');
      assert.equal(row.regionCode + '0', code);
      assert.ok(fields.every(k => typeof row[k] === 'string'));
      assert.ok(!rows.has(row.sourceRow));
      rows.add(row.sourceRow);
    }
    if (!i) assert.equal(raw.addresses[0].number, '１號');
    if (name === '布袋鎮') assert.equal(raw.villages.find(v => !v.name).code, '10010030S01');
    if (name === '鹿草鄉') {
      assert.deepEqual(raw.addresses.filter(r => !r.village).map(r => r.sourceRow), [130408, 130409]);
    }
    const input = applySourceExceptions(raw);
    assert.equal(input.addresses.length, records);
    assert.equal(input.villages.length, villages);
    assert.equal(new Set(input.addresses.map(r => r.village + '/' + r.neighborhood)).size, units);
    for (const mapping of config.schoolAddressMappings || []) {
      const hits = input.addresses.filter(r => mapping.sourceRows.includes(r.sourceRow));
      assert.equal(hits.length, mapping.expectedCount);
      for (const r of hits)
        assert.equal([r.street,r.locality,r.lane,r.alley,r.number].join('').normalize('NFKC'), mapping.address);
    }
  }
  assert.equal(rows.size, 198697);
  for (let n = 2; n <= 198698; n++) assert.ok(rows.has(n));
});
