const fs = require('node:fs');
const path = require('node:path');
const { serializeCollection } = require('./canonical.cjs');
const crypto = require('node:crypto');
const { validateCollectionBytes, validationPolicy } = require('./validator.cjs');
const packageInfo = require('../../package.json');

/** Publish a collection built from the supplied cityData; throws on any final validation failure. */
function publishCollection(outputPath, collection, { cityData, expectedMetric } = {}) {
  if (!cityData) throw new Error('發布成品必須提供 cityData 作米制回驗');
  const prepared = { ...collection, metadata: { ...collection.metadata, libraries: { ...collection.metadata.libraries, jsts: packageInfo.devDependencies.jsts }, validation_policy: validationPolicy, serialization: { encoding: 'UTF-8', keys: 'Unicode code point order', coordinates: 'unrounded JSON double precision', rings: 'CCW shells/CW holes; lexicographically least cyclic sequence', features: 'Unicode village code point order, numeric neighborhood order' } } };
  const bytes = serializeCollection(prepared);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporary = path.join(path.dirname(outputPath), `.${path.basename(outputPath)}.${crypto.randomUUID()}.tmp`);
  try {
    const descriptor = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    const finalBytes = fs.readFileSync(temporary);
    const validated = validateCollectionBytes(finalBytes, { cityData, expectedMetric });
    fs.renameSync(temporary, outputPath);
    return { ...validated, bytes: finalBytes };
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
module.exports = { publishCollection };
