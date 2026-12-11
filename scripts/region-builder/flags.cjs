const OUTSIDE = 1;
const CONFLICTING = 2;
const DIFFERENT_NEAREST = 4;
const TIED_NEAREST = 8;
const EXCLUDED_FROM_PAINT = OUTSIDE | CONFLICTING;
const AUDIT_FLAGS = [
  ['outside', OUTSIDE],
  ['conflicting', CONFLICTING],
  ['differentNearest', DIFFERENT_NEAREST],
  ['tiedNearest', TIED_NEAREST],
];

module.exports = {
  OUTSIDE,
  CONFLICTING,
  DIFFERENT_NEAREST,
  TIED_NEAREST,
  EXCLUDED_FROM_PAINT,
  AUDIT_FLAGS,
};
