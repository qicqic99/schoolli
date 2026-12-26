const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { loadInput, sha256 } = require('./region-builder/input.cjs');
const { serialize } = require('./region-builder/package.cjs');
const { loadRules } = require('./district-rules/build.cjs');
const ROOT = path.resolve(__dirname, '..');
const defaultSchoolDirectory = () => require('../data/site-indexes.json').schoolDirectory;
/** The pinned campus polygons used by the full build; pass it as `schoolExtents`. */
const defaultSchoolExtents = () => {
  const { file, sha256 } = require('../data/site-indexes.json').schoolExtents;
  return { path: path.join(ROOT, 'data', file), sha256 };
};
/** Build deterministic global indexes from existing packages; never writes region packages.
 * Inputs are file descriptors, not ambient directory state. Validation failures throw before publication.
 * Returns asset paths and gzip sizes; outputDir contains only derived website assets.
 */
async function runBuild({
  regions,
  rulesPaths,
  outputDir,
  allowSynthetic = false,
  campusReviews = require("../data/school-directory/campus-reviews.json"),
  campusBaseline = require("../data/school-directory/site-baseline.json"),
  reviewedAddresses,
  measureNationalBudget = true,
  administrationExtraPath,
  administrationPath = path.join(ROOT, 'data/administration/input.json.gz'),
  countyNotesPath = path.join(ROOT, 'data/administration/county-notes.json'),
  schoolDirectoryPath = path.join(
    ROOT,
    'data',
    defaultSchoolDirectory().file,
  ),
  schoolDirectorySha256 = defaultSchoolDirectory().sha256,
  schoolExtents,
  schoolExtentReviews = require('./site-indexes/extent-reviews.json'),
}) {
  const administration = loadInput(administrationPath);
  if (administrationExtraPath) {
    if (!allowSynthetic)
      throw new Error(
        '99 administration supplement is only allowed in test builds',
      );
    const extra = JSON.parse(fs.readFileSync(administrationExtraPath));
    if (extra.formatVersion !== 1)
      throw new Error('administration supplement formatVersion must be 1');
    for (const key of ['counties', 'regions', 'villages']) {
      for (const item of extra[key])
        if (!item.code.startsWith('99'))
          throw new Error(
            `administration supplement ${item.code} must use 99 codes`,
          );
      administration[key].push(...extra[key]);
    }
  }
  require('./site-indexes/validate.cjs').validateAdministration(
    administration,
    allowSynthetic,
  );
  const rules = rulesPaths.map(loadRules);
  const announcementIds = new Set();
  for (const rule of rules) {
    const id = rule.announcement?.id;
    if (
      typeof id !== 'string' ||
      !id ||
      id === '.' ||
      id === '..' ||
      /[\\/\0]/.test(id)
    )
      throw new Error(`invalid announcement asset identity ${id}`);
    if (announcementIds.has(id))
      throw new Error(`duplicate announcement ${id}`);
    announcementIds.add(id);
    require('./district-rules/validate.cjs').validateInventory(rule);
  }
  const directoryBytes = fs.readFileSync(schoolDirectoryPath);
  if (sha256(directoryBytes) !== schoolDirectorySha256)
    throw new Error('school directory SHA-256 mismatch');
  const directory = JSON.parse(directoryBytes);
  const notes = JSON.parse(fs.readFileSync(countyNotesPath));
  const packages = regions.map(({ packagePath, inputPath }) => {
    const bytes = fs.readFileSync(packagePath);
    const data = JSON.parse(bytes);
    if (data.formatVersion !== 2)
      throw new Error(
        `${data.region?.code} ${packagePath}: incompatible formatVersion ${data.formatVersion}`,
      );
    return { data, bytes, inputPath, input: require('./region-builder/source-exceptions.cjs').applySourceExceptions(loadInput(inputPath)) };
  });
  const collected = new Map();
  for (const p of packages) {
    const code = p.data.region.code;
    if (code.startsWith('99') && !allowSynthetic)
      throw new Error(
        `${code}: synthetic regions are only allowed in test builds`,
      );
    const area = administration.regions.find((r) => r.code === code);
    if (
      !area ||
      area.countyCode !== p.data.region.countyCode ||
      area.name !== p.data.region.name
    )
      throw new Error(`${code}: administrative region missing or inconsistent`);
    if (collected.has(code)) throw new Error(`duplicate region code ${code}`);
    if (!p.data.districts || !p.data.rules?.length)
      throw new Error(
        `${code}: collected packages require districts and rules`,
      );
    const { generation, ...content } = p.data;
    if (generation !== sha256(serialize(content)))
      throw new Error(`${code}: package generation does not match content`);
    require('./site-indexes/validate.cjs').validatePackageInput(
      p.data,
      p.input,
      p.inputPath,
    );
    require('./site-indexes/validate.cjs').validatePackageRules(
      p.data,
      p.input,
      rules,
    );
    collected.set(code, p);
  }
  const coverage = {
    formatVersion: 1,
    sources: administration.sources,
    regions: administration.regions.map(({ geometry, ...region }) => {
      const found = collected.get(region.code);
      if (!found) return { ...region, status: 'uncollected' };
      const p = found.data;
      return {
        ...region,
        status: 'collected',
        statistics: {
          villages: Object.keys(p.villages).length,
          neighborhoods: Object.values(p.villages).reduce((sum, v) => sum + v.neighborhoods.length, 0),
          records: p.stats.records,
          primarySchools: new Set(Object.values(p.districts).flatMap(d => d.primary.schools)).size,
          juniorSchools: new Set(Object.values(p.districts).flatMap(d => d.junior.schools)).size,
        },
        announcements: p.rules.map((ref) => {
          const a = rules.find(
            (r) => r.announcement.id === ref.announcementId,
          ).announcement;
          return { id: a.id, academicYear: a.academicYear, date: a.date, ...(a.academicYearUnlabelled ? { academicYearUnlabelled: true } : {}) };
        }),
        addressDate: p.sources.addresses.date,
        villageVersion: p.sources.villages.version,
        package: {
          path: `regions/${region.code}.json`,
          sha256: sha256(found.bytes),
          formatVersion: p.formatVersion,
          generation: p.generation,
          bytes: found.bytes.length,
          gzipBytes: zlib.gzipSync(found.bytes, { level: 9 }).length,
        },
      };
    }),
  };
  coverage.counties = administration.counties.map(({ geometry, ...county }) => {
    const areas = coverage.regions.filter((r) => r.countyCode === county.code),
      count = areas.filter((r) => r.status === 'collected').length;
    return {
      ...county,
      status:
        count === 0
          ? 'uncollected'
          : count === areas.length
            ? 'collected'
            : 'partial',
      regionCount: areas.length,
      collectedCount: count,
      reasons: notes[county.code] || [],
    };
  });
  const assets = {
    'coverage.json': coverage,
    'addresses.json':
      require('./site-indexes/addresses.cjs').buildAddressSearch(packages),
    'villages.json': {
      formatVersion: 1,
      villages: administration.villages
        .filter((v) => v.name)
        .map(({ geometry, ...v }) => ({
          ...v,
          collected: collected.has(v.regionCode),
        })),
    },
    'administration-exceptions.json': {
      formatVersion: 1,
      counts: {
        sourceRecords: administration.villages.length,
        searchableVillages: administration.villages.filter((v) => v.name)
          .length,
        unnamedVillages: administration.villages.filter((v) => !v.name).length,
      },
      villages: administration.villages
        .filter((v) => !v.name)
        .map(({ geometry, ...v }) => ({
          ...v,
          countyName: administration.counties.find(
            (c) => c.code === v.countyCode,
          ).name,
          regionName: administration.regions.find(
            (r) => r.code === v.regionCode,
          ).name,
          reason: '來源無村里名稱',
        })),
    },
    'boundaries/villages.json': {
      formatVersion: 1,
      simplification: administration.simplification,
      villages: administration.villages,
    },
    'boundaries/counties.json': {
      formatVersion: 1,
      simplification: administration.simplification,
      counties: administration.counties,
    },
    'boundaries/regions.json': {
      formatVersion: 1,
      simplification: administration.simplification,
      regions: administration.regions,
    },
  };
  assets['schools.json'] = require('./site-indexes/schools.cjs').buildSchools(
    directory,
    administration,
    rules,
    packages,
    reviewedAddresses,
  );
  assets['school-site-audit.json'] = require('./site-indexes/campuses.cjs').applyCampusReviews(
    assets['schools.json'], packages, campusReviews, campusBaseline,
    schoolExtents && {
      snapshot: require('./site-indexes/extents.cjs').loadExtents(schoolExtents.path, schoolExtents.sha256),
      administration, reviews: schoolExtentReviews,
    },
  );
  for (const [code, index] of Object.entries(
    require('./site-indexes/districts.cjs').buildSchoolDistricts(
      assets['schools.json'],
      packages,
      rules,
    ),
  ))
    assets[`school-districts/${code}.json`] = index;
  const { summarizeAnnouncement } = require('./site-indexes/announcements.cjs');
  for (const r of rules)
    assets[`announcements/${r.announcement.id}.json`] =
      summarizeAnnouncement(r, assets['schools.json']);
  const budgets = require('./site-indexes/budgets.cjs').measureBudgets(
    assets,
    coverage,
    packages,
    { measureNationalBudget },
  );
  fs.mkdirSync(outputDir, { recursive: true });
  const report = { formatVersion: 1, budgets, assets: [], schoolSites: {
    resolved: assets['schools.json'].schools.filter((s) => s.siteStatus.status === 'resolved').length,
    locatedByExtent: assets['school-site-audit.json'].rows.filter((row) => row.pointType === 'extent').length,
    uncollected: assets['schools.json'].schools.filter((s) => s.siteStatus.status === 'uncollected').length,
    addressMappings: assets['schools.json'].schools.filter((s) => s.siteStatus.addressMapping)
      .map((s) => ({ regionCode: s.regionCode, ...s.siteStatus.addressMapping })),
    unmatched: assets['schools.json'].schools.filter((s) => s.siteStatus.status === 'unmatched')
      .map((s) => ({ schoolCode: s.code, level: s.level, regionCode: s.regionCode, name: s.name,
        address: s.address, ...s.siteStatus })),
  } };
  for (const [name, value] of Object.entries(assets)) {
    const bytes = serialize(value),
      file = path.join(outputDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    report.assets.push({
      path: name,
      bytes: bytes.length,
      gzipBytes: zlib.gzipSync(bytes, { level: 9 }).length,
      sha256: sha256(bytes),
    });
  }
  return report;
}
module.exports = { runBuild, defaultSchoolExtents };
async function main() {
  const { values } = require('node:util').parseArgs({
    options: {
      'regions-dir': {
        type: 'string',
        default: path.join(ROOT, 'dist/regions'),
      },
      'inputs-dir': {
        type: 'string',
        default: path.join(ROOT, 'data/regions'),
      },
      'rules-dir': {
        type: 'string',
        default: path.join(ROOT, 'data/district-rules'),
      },
      'output-dir': { type: 'string', default: path.join(ROOT, 'dist') },
    },
  });
  const regions = fs
    .readdirSync(values['regions-dir'])
    .filter((name) => /^\d{8}\.json$/.test(name))
    .sort()
    .map((name) => ({
      packagePath: path.join(values['regions-dir'], name),
      inputPath: path.join(
        values['inputs-dir'],
        name.slice(0, -5),
        'input.json.gz',
      ),
    }));
  const rulesPaths = fs
    .readdirSync(values['rules-dir'], { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(values['rules-dir'], entry.name, 'rules.json'))
    .filter((file) => fs.existsSync(file))
    .sort();
  const report = await runBuild({
    regions,
    rulesPaths,
    outputDir: values['output-dir'],
    schoolExtents: defaultSchoolExtents(),
  });
  process.stdout.write(serialize(report));
}
if (require.main === module) {
  require('./heap.cjs').ensureHeap(24000);
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
