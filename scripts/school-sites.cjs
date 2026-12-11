// 將教育部名錄校址對到斗六市門牌座標（TWD97 / TM2 121）。
// 每所斗六市內學校必須恰好對到一筆門牌；市外學校保留名錄地址、不給座標。
const assert = require('node:assert/strict');

module.exports = function schoolSites() {
  const raw = require('../data/addresses.json');
  const source = require('../data/schools.json');
  const key = record => record.slice(4, 9).join('').normalize('NFKC');
  const schools = source.schools.map(school => {
    const base = { name: school.name, level: school.level, code: school.code, address: school.address, color: school.color };
    if (!school.match) {
      assert(school.outside, school.name + ' 缺少市外說明');
      return { ...base, outside: school.outside, site: null };
    }
    const hits = raw.filter(record => key(record) === school.match);
    assert.equal(hits.length, 1, school.name + ' 校址應恰好對到一筆門牌：' + school.match);
    const [record] = hits;
    return { ...base, site: { x: +record[9], y: +record[10], village: record[2], nei: +record[3], address: school.match } };
  });
  return { sources: source.sources, schools };
};
