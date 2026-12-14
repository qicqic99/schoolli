/** Iterate stored registrations without changing key spelling, order, or source record counts. */
export function* registrations(data) {
  for (const [positionKey, position] of Object.entries(data.positions))
    for (const [site, registration] of Object.entries(position.registrations)) {
      const [, villageCode, neighborhood] = site.split('~');
      yield { positionKey, site, registration, villageCode, neighborhood: Number(neighborhood) };
    }
}
/** Empty or malformed focus is null; neighborhood spelling is retained for route validation. */
export function parseFocus(value) {
  if (!value) return null;
  const [villageCode, list, extra] = value.split(':');
  if (!villageCode || !list || extra) return null;
  return { villageCode, neighborhoods: list.split(',') };
}
export function neighborhoodRanges(numbers) {
  const result = [];
  for (let i = 0; i < numbers.length; i++) {
    let end = i;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1)
      end++;
    result.push(end > i ? `${numbers[i]}–${numbers[end]}` : String(numbers[i]));
    i = end;
  }
  return result.join('、');
}
