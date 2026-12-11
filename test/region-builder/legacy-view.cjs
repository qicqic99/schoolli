const crypto = require('node:crypto');
const hash = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const order = (a, b) =>
  JSON.stringify(a).localeCompare(JSON.stringify(b), 'en');
function legacyView(city) {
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
                .map(([i, cell]) => [siteKey(g.sites[i]), cell])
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
