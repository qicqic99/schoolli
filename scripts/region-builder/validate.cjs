const { coordinateText } = require('./input.cjs');
function validateFields(input, { allowSynthetic = false } = {}) {
  const errors = [];
  if (input?.formatVersion !== 1)
    throw new Error(`formatVersion: unsupported ${input?.formatVersion}`);
  const config = input.config;
  if (!config || typeof config !== 'object')
    throw new Error('config: required');
  if (config.coordinateReferenceSystem === 'EPSG:3825')
    throw new Error('TM2 119 尚未支援');
  if (config.coordinateReferenceSystem !== 'EPSG:3826')
    throw new Error(
      `coordinateReferenceSystem: unsupported ${config.coordinateReferenceSystem}`,
    );
  const region = config.region;
  if (
    !region ||
    !/^\d{8}$/.test(region.code) ||
    typeof region.name !== 'string' ||
    !region.name ||
    !/^\d{5}$/.test(region.countyCode) ||
    !region.code.startsWith(region.countyCode)
  )
    throw new Error(
      'config.region: expected 8-digit region code, 5-digit countyCode and name',
    );
  if (!allowSynthetic && region.code.startsWith('99'))
    errors.push(`${region.code}: 正式建置拒絕合成區域代碼`);
  if (typeof config.addressRegionCode !== 'string' || !config.addressRegionCode)
    errors.push('addressRegionCode: required');
  if (!Array.isArray(input.villages) || !input.villages.length)
    throw new Error('villages: expected nonempty array');
  if (!Array.isArray(input.addresses))
    throw new Error('addresses: expected array');
  const codes = new Set(),
    names = new Set();
  for (const village of input.villages) {
    if (!village || !/^\d{11}$/.test(village.code))
      throw new Error(`village code: invalid ${village?.code}`);
    if (!allowSynthetic && village.code.startsWith('99'))
      errors.push(`${village.code}: 正式建置拒絕合成村里代碼`);
    if (codes.has(village.code)) errors.push(`${village.code}: 村里代碼重複`);
    if (names.has(village.name))
      errors.push(`${village.name}: 村里名稱重複 (${village.code})`);
    if (typeof village.name !== 'string' || !village.name)
      errors.push(`${village.code}: name required`);
    if (village.regionCode !== region.code)
      errors.push(
        `${village.code}: regionCode ${village.regionCode} does not match ${region.code}`,
      );
    codes.add(village.code);
    names.add(village.name);
  }
  if (!Array.isArray(config.aliases))
    throw new Error('config.aliases: expected array');
  const aliases = new Map();
  for (const alias of config.aliases) {
    if (
      !alias ||
      typeof alias.from !== 'string' ||
      !alias.from ||
      !names.has(alias.to) ||
      typeof alias.reason !== 'string' ||
      !alias.reason ||
      !Number.isSafeInteger(alias.expectedCount) ||
      alias.expectedCount < 0 ||
      aliases.has(alias.from) ||
      names.has(alias.from)
    )
      throw new Error(`alias ${alias?.from}: invalid definition`);
    aliases.set(alias.from, { ...alias, actual: 0 });
  }
  const unmatched = new Map();
  for (const [index, row] of input.addresses.entries()) {
    const where = `sourceRow ${row?.sourceRow ?? index + 1}`;
    if (!row || typeof row !== 'object') {
      errors.push(`${where}: invalid address row`);
      continue;
    }
    if (
      row.sourceRow !== undefined &&
      (!Number.isSafeInteger(row.sourceRow) || row.sourceRow <= 0)
    )
      errors.push(`${where}: invalid sourceRow`);
    if (row.regionCode !== config.addressRegionCode)
      errors.push(`${where}: regionCode ${row.regionCode}`);
    if (row.countyCode !== region.countyCode)
      errors.push(`${where}: countyCode ${row.countyCode}`);
    if (
      typeof row.neighborhood !== 'string' ||
      !/^\d+$/.test(row.neighborhood.normalize('NFKC')) ||
      !Number.isSafeInteger(Number(row.neighborhood.normalize('NFKC'))) ||
      Number(row.neighborhood.normalize('NFKC')) <= 0
    )
      errors.push(
        `${where}: neighborhood must be a positive integer (${row.neighborhood})`,
      );
    for (const axis of ['x', 'y']) {
      try {
        if (typeof row[axis] !== 'string')
          throw new Error('must be original decimal text');
        coordinateText(row[axis]);
      } catch (error) {
        errors.push(`${where}: ${axis}: ${error.message}`);
      }
    }
    for (const field of [
      'village',
      'street',
      'locality',
      'lane',
      'alley',
      'number',
    ])
      if (typeof row[field] !== 'string')
        errors.push(`${where}: ${field} must be text`);
    let name = row.village;
    if (aliases.has(name)) {
      const alias = aliases.get(name);
      name = alias.to;
      alias.actual++;
    }
    if (!names.has(name)) {
      if (!unmatched.has(name)) unmatched.set(name, []);
      unmatched.get(name).push(where);
    }
  }
  for (const [name, rows] of unmatched)
    errors.push(
      `${name}: ${rows.length} 筆門牌對不到村里 (${rows.join(', ')})`,
    );
  for (const alias of aliases.values())
    if (alias.actual !== alias.expectedCount)
      errors.push(
        `${alias.from}: alias count expected ${alias.expectedCount}, actual ${alias.actual}`,
      );
  for (const sourceName of ['addresses', 'villages']) {
    const source = input.sources?.[sourceName];
    if (
      !source ||
      !/^[a-f0-9]{64}$/.test(source.sha256) ||
      ['filename', 'date', 'downloadDate', 'url', 'version'].some(
        (k) => typeof source[k] !== 'string' || !source[k],
      )
    )
      errors.push(
        `sources.${sourceName}: filename, dates, url, version and SHA-256 required`,
      );
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
module.exports = { validateFields };

async function validateGeometry(villages) {
  const [{ default: GeoJSONReader }, { default: IsValidOp }] =
    await Promise.all([
      import('jsts/org/locationtech/jts/io/GeoJSONReader.js'),
      import('jsts/org/locationtech/jts/operation/valid/IsValidOp.js'),
    ]);
  const reader = new GeoJSONReader();
  for (const village of villages) {
    const where = `${village.code} (${village.name})`;
    const geometry = village.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type))
      throw new Error(`${where}: unsupported geometry type ${geometry?.type}`);
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.coordinates;
    if (!Array.isArray(polygons) || !polygons.length)
      throw new Error(`${where}: empty geometry`);
    for (const [pi, polygon] of polygons.entries()) {
      if (!Array.isArray(polygon) || !polygon.length)
        throw new Error(`${where}: polygon ${pi} empty`);
      for (const [ri, ring] of polygon.entries()) {
        const context = `${where} polygon ${pi} ring ${ri}`;
        if (!Array.isArray(ring) || ring.length < 4)
          throw new Error(`${context}: 環少於 4 點`);
        if (
          ring.some(
            (p) =>
              !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite),
          )
        )
          throw new Error(`${context}: 座標必須是有限二維數值`);
        if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1])
          throw new Error(`${context}: 環未閉合`);
      }
      const operation = new IsValidOp(
        reader.read({ type: 'Polygon', coordinates: polygon }),
      );
      if (!operation.isValid()) {
        const reason = operation.getValidationError().toString();
        const label = /Hole lies outside shell/.test(reason)
          ? '洞在外環外'
          : /[Ss]elf-intersection/.test(reason)
            ? '自交'
            : '無效幾何';
        throw new Error(`${where} polygon ${pi}: ${label} (${reason})`);
      }
    }
    const operation = new IsValidOp(reader.read(geometry));
    if (!operation.isValid())
      throw new Error(
        `${where}: 部件重疊或無效 MultiPolygon (${operation.getValidationError()})`,
      );
  }
}
module.exports.validateGeometry = validateGeometry;
