const { sha256 } = require('../../scripts/region-builder/input.cjs');
const hash = (value) => sha256(JSON.stringify(value));
const order = (a, b) =>
  JSON.stringify(a).localeCompare(JSON.stringify(b), 'en');
function normalizedCell(cell) {
  const rotations = [];
  for (let offset = 0; offset < cell.length; offset += 2)
    rotations.push([...cell.slice(offset), ...cell.slice(0, offset)]);
  rotations.sort((a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  });
  return rotations[0] ?? [];
}
function legacyView(city, { normalizeCells = false } = {}) {
  return Object.fromEntries(
    city.groups
      .map((g) => {
        const siteKey = (s) => `${s[0]},${s[1]}~${s[2]}`;
        const sites = g.sites
          .map((s) => [
            siteKey(s),
            s.slice(0, 4),
            [...s[4]].sort(),
            s[5] === null ? null : siteKey(g.sites[s[5]]),
          ])
          .sort(order);
        return [
          g.name,
          {
            geometry: hash(g.ring),
            sites: hash(sites),
            cells: hash(
              g.cells
                .map(([i, cell]) => [
                  siteKey(g.sites[i]),
                  normalizeCells ? normalizedCell(cell) : cell,
                ])
                .sort(order),
            ),
            edges: hash([...g.edges].sort(order)),
            labels: hash(g.labels),
            neighborhoods: hash(g.neis),
            box: hash(g.box),
            records: g.sites.reduce((n, s) => n + s[4].length, 0),
            registrations: g.sites.length,
          },
        ];
      })
      .sort(([a], [b]) => a.localeCompare(b, 'en')),
  );
}
module.exports = { legacyView, hash };
