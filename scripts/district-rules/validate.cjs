const { neighborhoodSet } = require('./neighborhood-set.cjs');
const { scopeDefinition } = require('./scopes.cjs');
const NOTE_TAGS = new Set([
  '總量管制', '實驗教育', '年級限定', '新生限定', '有效期間', '過渡規定', '歷史說明',
]);
function validateNoteTags(tags, field, rowId) {
  if (!Array.isArray(tags) || !tags.length ||
    tags.some((tag) => !NOTE_TAGS.has(tag)) || new Set(tags).size !== tags.length)
    throw new Error(`row ${rowId}: ${field} must contain fixed school-note tags`);
}
function validateInventory(rules) {
  if (rules.formatVersion !== 1)
    throw new Error('Unsupported rules formatVersion');
  for (const field of [
    'id',
    'authority',
    'countyCode',
    'academicYear',
    'date',
    'name',
    'url',
    'sha256',
    'regions',
    'attachments',
  ])
    if (!rules.announcement?.[field])
      throw new Error(`Announcement missing ${field}`);
  if (!/^[a-f0-9]{64}$/.test(rules.announcement.sha256))
    throw new Error('Invalid announcement SHA-256');
  const rows = new Set(rules.rowInventory);
  const done = new Set();
  for (const row of rules.transcribedRows) {
    if (!rows.has(row) || done.has(row))
      throw new Error(`Invalid or duplicate row ${row}`);
    done.add(row);
  }
  const entries = new Set();
  const schoolEntries = new Set();
  const fragments = new Map(rules.fragmentInventory.map((f) => [f.id, f]));
  const used = new Map();
  for (const entry of rules.entries) {
    if (!done.has(entry.rowId) || entries.has(entry.rowId))
      throw new Error(`Unexpected or duplicate entry row ${entry.rowId}`);
    if (!rules.schoolDirectory.schools.some((school) =>
      school.code === entry.schoolCode && school.level === entry.level))
      throw new Error(`row ${entry.rowId}: unknown school code or level ${entry.schoolCode}`);
    const schoolKey = [
      entry.schoolCode,
      entry.level,
      entry.branchName || '',
    ].join('/');
    if (schoolEntries.has(schoolKey))
      throw new Error(
        `row ${entry.rowId}: duplicate school/level/campus entry ${schoolKey}`,
      );
    schoolEntries.add(schoolKey);
    entries.add(entry.rowId);
    for (const note of entry.notes) {
      if ('tag' in note) throw new Error(`row ${entry.rowId}: use tags, not tag`);
      validateNoteTags(note.tags, 'tags', entry.rowId);
    }
    for (const item of [
      ...entry.statements,
      ...entry.notes,
      ...entry.omitted,
    ]) {
      if (!item.fragmentIds?.length)
        throw new Error(`row ${entry.rowId}: missing source fragments`);
      if (entry.omitted.includes(item) && !item.reason)
        throw new Error(`row ${entry.rowId}: omission needs reason`);
      for (const id of item.fragmentIds) {
        const f = fragments.get(id);
        // A sentence can yield multiple statements, but may have only one disposition category.
        const kind = entry.statements.includes(item)
          ? 'statement'
          : entry.notes.includes(item)
            ? 'note'
            : 'omitted';
        if (!f || f.rowId !== entry.rowId)
          throw new Error(`row ${entry.rowId}: invalid fragment ${id}`);
        if (used.has(id) && used.get(id) !== kind)
          throw new Error(`row ${entry.rowId}: conflicting fragment ${id}`);
        used.set(id, kind);
      }
    }
  }
  for (const row of done)
    if (!entries.has(row)) throw new Error(`Missing entry row ${row}`);
  for (const f of rules.fragmentInventory)
    if (done.has(f.rowId) && !used.has(f.id))
      throw new Error(`row ${f.rowId}: unmatched source fragment ${f.id}`);
  if (rules.complete)
    for (const row of rows)
      if (!done.has(row)) throw new Error(`Untranscribed row ${row}`);
  return {
    untranscribedRows: [...rows].filter((row) => !done.has(row)),
    unmatchedFragments: [],
  };
}
function validateMirrors(all, regionCode, neighborhoodsByVillage) {
  const { matches, key, schoolKey } = require('./resolve.cjs');
  const local = all.filter(
    (s) => s.scope.regionCode === regionCode && s.role === 'primary',
  );
  const signature = (s) =>
    key({
      level: s.level,
      units: [...neighborhoodsByVillage].flatMap(([code, numbers]) => [...numbers]
        .filter((number) => matches(s, regionCode, code, number))
        .map((number) => code + '/' + number)).sort(),
      condition: s.condition || null,
      studentGender: s.studentGender || null,
      necessaryCondition: s.necessaryCondition || null,
      schools: schoolKey(s),
    });
  for (const s of local) {
    if (s.schools.length < 2 || s.unpaired) continue;
    for (const school of s.schools)
      if (
        !local.some(
          (other) =>
            other.owner === school && signature(other) === signature(s),
        )
      )
        throw new Error(`row ${s.rowId}: 自由學區缺少對列 ${school}`);
  }
}
function validateStatements(rules, all, input) {
  const ids = new Set();
  const names = rules.villageNames || [];
  for (const s of all) {
    const fail = (message) => {
      throw new Error(`row ${s.rowId} statement ${s.id}: ${message}`);
    };
    if (
      s.unpaired &&
      (!Number.isInteger(s.unpaired.page) ||
        s.unpaired.page < 1 ||
        !s.unpaired.reason)
    )
      fail('公告未對列 requires a source page and explanation');
    if (!s.id || ids.has(s.id)) fail('duplicate statement ID');
    if (s.noteTags !== undefined) validateNoteTags(s.noteTags, 'noteTags', s.rowId);
    ids.add(s.id);
    if (
      !['primary', 'junior'].includes(s.level) ||
      !['primary', 'optional'].includes(s.role)
    )
      fail('invalid level or role');
    if (!s.sourceText || !s.label || !Number.isInteger(s.page) || s.page < 1)
      fail('missing sourceText, label or page');
    if (
      !Array.isArray(s.schools) ||
      (!s.schools.length && s.condition?.kind !== 'unknown')
    )
      fail(
        'empty school set is only allowed for an unspecified unknown branch',
      );
    if (!s.scope || typeof s.scope !== 'object') fail('missing scope');
    if (s.scope.exclude !== undefined &&
      (s.scope.kind !== 'neighborhoods' || !Array.isArray(s.scope.exclude) ||
        !s.scope.exclude.length || s.scope.neighborhoods !== undefined))
      fail('exclude requires neighborhoods scope without an inclusion list');
    if (new Set(s.schools).size !== s.schools.length)
      fail('duplicate school code in set');
    if (s.studentGender !== undefined &&
      (!['male', 'female'].includes(s.studentGender) || s.condition?.kind !== 'unknown'))
      fail('studentGender requires male or female and an unknown condition');
    if (s.necessaryCondition && s.condition?.kind !== 'unknown')
      fail('necessaryCondition is only valid for unknown statements');
    if (
      s.scope.kind === 'local' &&
      (!s.interpretation?.reason || s.condition?.kind !== 'unknown')
    )
      fail('local scope needs unknown condition and interpretation reason');
    if (s.interpretation && !s.interpretation.reason)
      fail('interpretation requires reason');
    for (const [c, necessary] of [
      [s.condition, false],
      [s.necessaryCondition, true],
    ])
      if (c) {
        if (
          !['student', 'unknown', 'parity', 'range', 'addresses'].includes(
            c.kind,
          )
        )
          fail('unsupported condition kind');
        if (necessary && !['parity', 'range', 'addresses'].includes(c.kind))
          fail('necessary condition must be calculable');
        if (c.kind === 'student' && !['male', 'female'].includes(c.gender))
          fail('invalid student gender');
        if (c.kind === 'unknown' && !c.text)
          fail('unknown condition requires original description');
        if (['parity', 'range'].includes(c.kind)) {
          if (c.lane !== undefined && (typeof c.lane !== 'string' ||
            (c.lane !== '' && !/^\d+(?:之\d+)?巷$/u.test(c.lane.normalize('NFKC'))) || c.field === 'lane'))
            fail('lane must be an exact lane on a house-number condition');
          if (c.field && !['number', 'lane'].includes(c.field))
            fail('invalid address field');
          if (!necessary && !c.street)
            fail('address condition requires exact street');
          if (c.parity && !['odd', 'even'].includes(c.parity))
            fail('invalid parity');
          if (c.kind === 'parity' && !c.parity) fail('missing parity');
          if (
            c.kind === 'range' &&
            (!Number.isSafeInteger(c.from) ||
              !Number.isSafeInteger(c.to) ||
              c.from < 0 ||
              c.from > c.to)
          )
            fail('invalid inclusive number range');
        }
        if (
          c.kind === 'addresses' &&
          (!Array.isArray(c.addresses) ||
            !c.addresses.length ||
            c.addresses.some((x) => typeof x !== 'string' || !x))
        )
          fail('invalid full address list');
      }
    try { neighborhoodSet(s.scope.neighborhoods, s.scope.exclude); }
    catch (error) { fail(error.message); }
    for (const code of new Set([s.owner, ...s.schools])) {
      const school = rules.schoolDirectory.schools.find(
        (x) => x.code === code && x.level === s.level,
      );
      if (!school) fail(`unknown school code or level ${code}`);
      if (
        school.countyCode !== rules.announcement.countyCode &&
        !s.crossCounty?.sourceText
      )
        fail(`跨縣市 school ${code} requires original text`);
    }
    if (s.scope.kind === 'county') {
      if (s.scope.countyCode !== rules.announcement.countyCode)
        fail('county scope must identify the announcement county');
      if (s.role !== 'optional') fail('縣市範圍只能為其他可選');
      continue;
    }
    if (!s.scope.regionCode) fail('scope requires regionCode');
    const definition = scopeDefinition(s.scope);
    if (!definition) fail('invalid scope kind');
    if (!definition.village) continue;
    const official = names.find(
      (v) =>
        v.villageCode === s.scope.villageCode &&
        v.regionCode === s.scope.regionCode,
    );
    const alias = rules.nameMappings?.find(
      (m) =>
        m.regionCode === s.scope.regionCode &&
        m.sourceName === s.scope.sourceName &&
        m.villageCode === s.scope.villageCode &&
        m.reason,
    );
    if (!official || (!alias && official.name !== s.scope.sourceName))
      fail(`公告村里名稱無法對應正式代碼: ${s.scope.sourceName}`);
    if (
      s.scope.regionCode === input.config.region.code &&
      !input.villages.some(
        (v) => v.code === s.scope.villageCode && v.name === official.name,
      )
    )
      fail('official village code/name differs from normalized input');
  }
}
function scopeOverlap(a, b) {
  if (a.villageCode && b.villageCode && a.villageCode !== b.villageCode)
    return false;
  return neighborhoodSet(a.neighborhoods, a.exclude).overlaps(neighborhoodSet(b.neighborhoods, b.exclude));
}
function validateAddressDefinitions(all, regionCode) {
  const { isAddressCondition, definitionsOverlap } = require('./address.cjs');
  const { rank, matches, schoolKey } = require('./resolve.cjs');
  const local = all.filter(
    (s) =>
      s.scope.regionCode === regionCode &&
      s.role === 'primary' &&
      isAddressCondition(s.condition),
  );
  for (let i = 0; i < local.length; i++)
    for (let j = i + 1; j < local.length; j++) {
      const a = local[i],
        b = local[j];
      if (
        a.level !== b.level ||
        rank(a) !== rank(b) ||
        schoolKey(a) === schoolKey(b)
      )
        continue;
      const overlap = scopeOverlap(a.scope, b.scope);
      if (overlap && definitionsOverlap(a.condition, b.condition))
        throw new Error(
          `rows ${a.rowId}, ${b.rowId}: 門牌分支定義重疊 (${a.id}, ${b.id})`,
        );
    }
}
module.exports = {
  validateInventory,
  validateMirrors,
  validateStatements,
  validateAddressDefinitions,
};
