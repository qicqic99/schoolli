const { buildFeatureCollection } = require('./collection.cjs');
const { serializeCollection } = require('./canonical.cjs');
const { describeMetricArtifacts } = require('./metric-inventory.cjs');
const normalizationPolicy = require('./normalization-policy.json');
const packageInfo = require('../../package.json');

const serializationPolicy = {
  encoding: 'UTF-8', keys: 'Unicode code point order', coordinates: 'unrounded JSON double precision',
  rings: 'CCW shells/CW holes; lexicographically least cyclic sequence',
  features: 'Unicode village code point order, numeric neighborhood order',
};

function publicationMetadata(metadata, validationPolicy) {
  return { ...metadata, libraries: { ...metadata.libraries, jsts: packageInfo.devDependencies.jsts }, validation_policy: validationPolicy, serialization: serializationPolicy };
}

/** Snapshot required metadata from trusted inputs, independently of the collection being published.
 * Callers supply their selected scope and source provenance; prepared exports also supply the GEOS inventory.
 * The snapshot owns its values, so a shared source/policy object cannot change the expectation during I/O.
 */
function buildPublicationContract(context, validationPolicy) {
  const { cityData, selection, sources, inventory } = context;
  if (!cityData || !Array.isArray(cityData.groups)) throw new Error('發布成品必須提供 cityData 作米制回驗');
  if (!Object.hasOwn(context, 'selection') || !sources || typeof sources !== 'object' || Array.isArray(sources)) throw new Error('發布契約必須提供可信 selection 與 sources');
  if (context.expectedMetric && !inventory) throw new Error('正規化發布契約必須提供完整 inventory 與附檔');
  if (inventory) {
    for (const [name, type, stage] of [['raw', 'MetricNeighborhoodCollection', 'raw'], ['normalized', 'MetricNeighborhoodCollection', 'normalized'], ['differences', 'MetricNormalizationDifferenceReport', undefined]]) {
      validateRequiredMembers(inventory[name], { schema_version: 1, type, ...(stage ? { stage } : {}), coordinate_reference_system: 'EPSG:3826', sources, normalization_policy: normalizationPolicy }, `inventory.${name}`);
      validateRequiredMembers(inventory[name].engine, inventory.normalized.engine, `inventory.${name}.engine`);
    }
  }
  const expected = buildFeatureCollection(cityData, selection, sources, inventory);
  const metadata = publicationMetadata(expected.metadata, validationPolicy);
  if (inventory) metadata.metric_artifacts = describeMetricArtifacts(inventory).references;
  return JSON.parse(serializeCollection({ type: 'FeatureCollection', metadata, features: [] })).metadata;
}

/** Required members must match; unrelated RFC 7946 foreign members remain permitted. */
function validateRequiredMembers(actual, expected, location = 'metadata') {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) throw new Error(`${location}: 發布契約陣列核銷不符`);
    expected.forEach((value, index) => validateRequiredMembers(actual[index], value, `${location}[${index}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) throw new Error(`${location}: 發布契約物件缺失`);
    for (const [name, value] of Object.entries(expected)) validateRequiredMembers(actual[name], value, `${location}.${name}`);
    return;
  }
  if (actual !== expected) throw new Error(`${location}: 發布契約不符`);
}
module.exports = { buildPublicationContract, publicationMetadata, validateRequiredMembers };
