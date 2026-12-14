const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    audit: { type: 'string', default: 'dist/school-site-audit.json' },
  },
});
const [code, level, id = 'main'] = positionals;
const row = JSON.parse(fs.readFileSync(values.audit)).rows.find(
  (r) => r.schoolCode === code && r.level === level && r.id === id,
);
if (!row)
  throw Error(
    'Usage: node scripts/campus-review-template.cjs CODE primary|junior [campus-id] [--audit FILE]',
  );
const { schoolCode, regionCode, name, address, expected } = row;
console.log(
  JSON.stringify(
    {
      schoolCode,
      level,
      id,
      regionCode,
      name,
      address,
      expected,
      reviewStatus: 'pending',
      reason: '',
      evidence: [{ url: '', date: '', quote: '' }],
    },
    null,
    2,
  ),
);
