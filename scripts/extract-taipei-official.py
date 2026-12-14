"""Build the independent county snapshot. Run with python3 -I, never unpack ZIPs."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy

import shapely
from shapely.geometry import mapping

HERE = Path(__file__).resolve().parent
load = runpy.run_path(str(HERE / 'python-module.py'))['load_module']
report = load('report', HERE / 'taipei-comparison/report.py')
writer = load('snapshot', HERE / 'normalized-snapshot.py')


def extract(cache, output):
    sources = json.loads((report.HERE / 'sources.json').read_text())
    files = {}
    for key in ('neighborhoods', 'villages'):
        source = sources[key]
        path = cache / source.pop('cacheDirectory') / source['filename']
        if hashlib.sha256(path.read_bytes()).hexdigest() != source['sha256']:
            raise ValueError(f'SHA-256 mismatch: {path}')
        files[key] = path
    villages = [row for _, row, _ in report.sources_module.shp_records(
        files['villages'], sources['villages']['version']) if row['COUNTYCODE'] == '63000']
    units, crosswalk, exceptions, counts = report.official_units(files, sources, villages)
    if exceptions.get('crosswalkUnmatched') or exceptions.get('crosswalkAmbiguous'):
        raise ValueError(json.dumps(exceptions, ensure_ascii=False))
    geometries = [unit['geometry'] for unit in units]
    tree = shapely.STRtree(geometries)
    overlaps = []
    for part in shapely.get_parts(report.metrics.multi_coverage(geometries)):
        if part.area <= 0:
            continue
        owners = sorted(int(i) for i in tree.query(part) if part.intersection(geometries[i]).area > 0)
        if len(owners) < 2:
            raise ValueError(f'Unresolved overlap: {part}')
        overlaps.append({'area': part.area, 'geometry': mapping(part),
                         'regionCode': min(units[i]['districtCode'] for i in owners),
                         'members': sorted({m for i in owners for m in units[i]['members']})})
    normalized = []
    for unit in units:
        geometry = unit['geometry']
        label = geometry.representative_point()
        normalized.append({'villageCode': unit['members'][0].split(':')[0],
                           'numbers': sorted(int(m.split(':')[1]) for m in unit['members']),
                           'sourceRows': sorted(map(int, unit['sourceIds'])),
                           'geometry': mapping(geometry), 'label': [label.x, label.y]})
    snapshot = {'formatVersion': 1, 'countyCode': '63000', 'coordinateReferenceSystem': 'EPSG:3826',
                'source': {'agency': '臺北市民政局', **sources['neighborhoods']},
                'villageSha256': sources['villages']['sha256'], 'crosswalk': crosswalk,
                'exceptions': exceptions, 'counts': counts, 'units': normalized, 'overlaps': overlaps}
    content = json.dumps(snapshot, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    print(counts, {k: len(v) for k, v in exceptions.items()}, len(overlaps))
    print(writer.write_snapshot(output, content.encode()))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir', type=Path, default=report.sources_module.RAW_CACHE)
    parser.add_argument('--output-dir', type=Path, default=HERE.parent / 'data/official-neighborhoods/63000')
    args = parser.parse_args()
    extract(args.cache_dir, args.output_dir)
