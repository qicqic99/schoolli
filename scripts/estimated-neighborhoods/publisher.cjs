const fs = require('node:fs');
const path = require('node:path');
const { serializeCollection } = require('./canonical.cjs');
const crypto = require('node:crypto');
const { validateCollectionBytes, validationPolicy } = require('./validator.cjs');
const { buildPublicationContract, publicationMetadata } = require('./publication-contract.cjs');

function verifyPublicationFiles(outputPath, contract, sourceFiles) {
  for (const artifact of contract.metric_artifacts?.artifacts || []) {
    let bytes;
    try { bytes = fs.readFileSync(path.join(path.dirname(outputPath), artifact.path)); }
    catch (error) { throw new Error(`${artifact.kind}: 無法讀取發布附檔 (${error.code})`); }
    if (bytes.length !== artifact.bytes || crypto.createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) throw new Error(`${artifact.kind}: 發布附檔位元組或 SHA-256 不符`);
  }
  for (const [name, filename] of Object.entries(sourceFiles || {})) {
    const bytes = fs.readFileSync(filename);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== contract.sources[name]?.sha256) throw new Error(`${name}: 發布來源 SHA-256 契約不符`);
  }
}

/** Publish a collection built from the supplied cityData; throws on any final validation failure. */
function publishCollection(outputPath, collection, context = {}) {
  const { cityData, inventory } = context;
  const contract = buildPublicationContract(context, validationPolicy);
  const expectedMetric = inventory ? new Map(inventory.normalized.entries.map(entry => [JSON.stringify([entry.village, entry.neighborhood]), entry.polygons])) : undefined;
  if (!cityData) throw new Error('發布成品必須提供 cityData 作米制回驗');
  const prepared = { ...collection, metadata: publicationMetadata(collection.metadata, validationPolicy) };
  const bytes = serializeCollection(prepared);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporary = path.join(path.dirname(outputPath), `.${path.basename(outputPath)}.${crypto.randomUUID()}.tmp`);
  try {
    const descriptor = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    const finalBytes = fs.readFileSync(temporary);
    const validated = validateCollectionBytes(finalBytes, { cityData, expectedMetric, contract });
    verifyPublicationFiles(outputPath, contract, context.sourceFiles);
    fs.renameSync(temporary, outputPath);
    return { ...validated, bytes: finalBytes };
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
module.exports = { publishCollection };
