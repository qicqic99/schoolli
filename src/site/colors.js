/** CSS owns shared display roles; resolve once per page, after the stylesheet loads. */
const style = getComputedStyle(document.documentElement);
export const colors = Object.fromEntries(
  [
    'outside',
    'line',
    'plate-blue',
    'plate-deep',
    'ink',
    'panel',
    'selected',
    'muted',
    'audit',
    'pending',
  ].map((role) => [role, style.getPropertyValue('--' + role).trim()]),
);
