const { coordinateText, normalizeAddress } = require('./input.cjs');

function neighborhoodNumber(value) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC');
  const number = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(number) && number > 0
    ? number
    : null;
}

function positionKey(row) {
  return `${coordinateText(row.x)}_${coordinateText(row.y)}`;
}

function registrationKey(position, villageCode, neighborhood) {
  return `${position}~${villageCode}~${neighborhood}`;
}

function addressText(row) {
  return normalizeAddress(
    [row.street, row.locality, row.lane, row.alley, row.number].join(''),
  );
}

function addressKey(registration, text) {
  return `${registration}~${text}`;
}

module.exports = {
  neighborhoodNumber,
  positionKey,
  registrationKey,
  addressText,
  addressKey,
};
