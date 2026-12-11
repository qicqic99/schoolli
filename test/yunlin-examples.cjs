const assert = require('node:assert/strict');
// Literal school codes, townships, village names and PDF pages are the reviewed announcement examples.
function checkExamples(region) {
  const code = region.region.code;
  function result(village, number, level = 'junior') {
    const v = Object.values(region.villages).find(v => v.name === village);
    assert.ok(v, `${code} ${village}`);
    return region.districts[v.code + '/' + number][level];
  }
  function expect(village, number, level, kind, schools, page, label) {
    const r = result(village, number, level);
    assert.equal(r.kind, kind, `${code} ${village}/${number} ${level}`);
    assert.deepEqual(r.schools, [...schools].sort());
    if (page) assert.ok(r.sources.some(s => s.page === page), `${village} page ${page}`);
    if (label) assert.equal(r.label, label);
    return r;
  }
  if (code === '10009010') assert.equal(result('社口里', 12, 'primary').kind, 'pending');
  if (code === '10009070') {
    for (const n of [1, 9]) expect('田心村', n, 'junior', 'single', ['094516'], 1);
    for (const n of [10, 11]) expect('田心村', n, 'junior', 'single', ['094512'], 1);
    expect('華南村', 1, 'junior', 'free', ['094512','094544'], 2);
    for (const name of ['樟湖村','草嶺村']) expect(name, 1, 'junior', 'free', ['094512','094544','094527'], 2);
    for (const n of [12, 15]) assert.match(result('荷苞村', n, 'primary').label, /公告未列共用學校/);
    for (let n = 1; n <= 8; n++) expect('樟湖村', n, 'primary', 'pending', [], null, '公告未載明');
    assert.deepEqual(region.unmappedLocalities.map(s => s.scope.locality).sort(), ['圳頭坑','石仔坑']);
    assert.equal(region.sourceExclusions.excludedRecords, 1);
  }
  if (code === '10009100') {
    expect('湖本村', 1, 'junior', 'free', ['094529','094530','091502'], 1);
    assert.match(result('坪頂村', 1, 'primary').label, /公告未列共用學校/);
    for (const n of [19, 20]) assert.match(result('林茂村', n, 'primary').label, /公告未列共用學校/);
  }
  if (code === '10009080') {
    for (const n of [7,11]) expect('豐田村', n, 'junior', 'free', ['094503','094502'], 3);
    expect('豐田村', 1, 'junior', 'single', ['094503'], 3);
  }
  if (code === '10009040') {
    expect('大新里', 1, 'primary', 'single', ['094638'], 13);
    expect('大新里', 2, 'primary', 'single', ['094685'], 16);
    expect('福興里', 1, 'primary', 'single', ['094680'], 16);
    for (const n of [5,7,14,16]) assert.equal(result('正興里', n, 'primary').kind, 'byAddress');
    for (const [text, kind, schools] of [['福興路118巷5號','single',['094681']],['福興路103巷13號','pending',['094680']]]) {
      const key = Object.keys(region.addressDistricts).find(k => k.endsWith('~10009040004~5~' + text));
      assert.ok(key, text);
      const r = result('正興里',5,'primary').branches.find(b => b.id === region.addressDistricts[key].primary).result;
      assert.equal(r.kind,kind); assert.deepEqual(r.schools,schools);
      assert.ok(r.sources.some(s => s.page === 16));
    }
    const noLane = Object.keys(region.addressDistricts).find(k => k.includes('~10009040004~5~') && !/[巷弄]/.test(k.split('~')[3]));
    assert.ok(noLane);
    assert.equal(result('正興里',5,'primary').branches.find(b => b.id === region.addressDistricts[noLane].primary).result.label,'公告未載明');
    const junior = result('正興里',1);
    assert.equal(junior.kind, 'byStudent');
    assert.deepEqual(junior.branches.find(b => b.condition.gender === 'male').result.schools,['094519']);
    assert.deepEqual(junior.branches.find(b => b.condition.gender === 'female').result.schools,['091503']);
  }
  if (code === '10009030') {
    expect('建國里', 1, 'junior', 'single', ['094518'], 4);
    expect('德興里', 1, 'junior', 'free', ['094543','094518'], 3);
    const r = result('建國里',1,'primary');
    assert.equal(r.kind,'pending'); assert.match(r.label,/建國三、四村/);assert.match(r.label,/建國一、二村/);
  }
  if (code === '10009110') for (const name of ['義庄村','楊賢村']) {
    const r = result(name,1);assert.equal(r.kind,'byStudent');
    assert.deepEqual(r.branches.find(b => b.condition.gender === 'male').result.schools,['094508']);
    assert.deepEqual(r.branches.find(b => b.condition.gender === 'female').result.schools,['091503','094508']);
  }
  if (code === '10009150') assert.match(result('潮厝村',1,'primary').label,/公告未列共用學校/);
  if (code === '10009160') expect('五榔村',1,'primary','single',['094675'],16,'臺西國小（含五榔分校）');
  if (code === '10009130') {
    expect('海豐村',1,'primary','single',['094702'],17,'麥寮國小（海豐分校）');
    expect('海豐村',7,'primary','single',['094702'],17,'麥寮國小');
    expect('中興村',1,'primary','single',['094703'],18,'橋頭國小（許厝分校）');
  }
  if (code === '10009060') for (const name of ['番溝里','大北里']) expect(name,1,'primary','single',['094709'],18,'好收國小（育英分校）');
  if (code === '10009190') expect('台子村',1,'junior','single',['094522'],5);
}
module.exports = { checkExamples };
