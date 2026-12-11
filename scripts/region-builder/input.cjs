const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const normalizeAddress = (s) =>
  s
    .normalize('NFKC')
    .replaceAll('G-', '巷')
    .replaceAll('H-', '弄')
    .replaceAll('I-', '號')
    .replace('路ㄧ段', '路一段');
function loadInput(inputPath) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(path.dirname(inputPath), 'input-manifest.json')),
  );
  const bytes = fs.readFileSync(inputPath);
  if (
    manifest.formatVersion !== 1 ||
    manifest.file !== path.basename(inputPath) ||
    manifest.bytes !== bytes.length ||
    !/^[a-f0-9]{64}$/.test(manifest.sha256)
  )
    throw new Error(
      `${path.basename(inputPath)}: normalized input manifest mismatch (formatVersion, file, bytes or SHA-256)`,
    );
  if (sha256(bytes) !== manifest.sha256)
    throw new Error(`${manifest.file}: normalized input SHA-256 mismatch`);
  return JSON.parse(zlib.gunzipSync(bytes));
}
// Decimal text is never round-tripped through Number: distinct source decimals stay distinct keys.
function coordinateText(value) {
  let text = value.normalize('NFKC').trim();
  if (
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ||
    !Number.isFinite(Number(text))
  )
    throw new Error(`invalid decimal coordinate: ${value}`);
  let sign = text.startsWith('-') ? '-' : '';
  text = text.replace(/^[+-]/, '');
  let [integer, fraction = ''] = text.split('.');
  integer = integer.replace(/^0+(?=\d)/, '') || '0';
  fraction = fraction.replace(/0+$/, '');
  if (integer === '0' && !fraction) sign = '';
  return sign + integer + (fraction ? '.' + fraction : '');
}
module.exports = { loadInput, sha256, normalizeAddress, coordinateText };
