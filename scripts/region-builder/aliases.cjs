function resolveVillageName(name, aliases) {
  return aliases.get(name)?.to ?? name;
}

function aliasUsage(aliases, rows) {
  const counts = new Map(aliases.map((alias) => [alias.from, 0]));
  for (const row of rows)
    if (counts.has(row?.village))
      counts.set(row.village, counts.get(row.village) + 1);
  return aliases.map((alias) => ({
    ...alias,
    actualCount: counts.get(alias.from),
  }));
}

module.exports = { resolveVillageName, aliasUsage };
