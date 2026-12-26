"""Normalize the hash-pinned NLSC campus extents into one offline snapshot.

Run with python3 -I. Downloaded archives are read as data and never extracted.
Zone 119 polygons are re-projected so every ring uses EPSG:3826 metres.
"""
from pathlib import Path
from struct import unpack, unpack_from
from zipfile import ZipFile
import argparse
import gzip
import hashlib
import importlib.util
import json
import re

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DIRECTORY = ROOT/'data/school-directory/nlsc-1151110'
PROJECTIONS = {121: ('EPSG:3826', 121.0), 119: ('EPSG:3827', 119.0)}
FIELDS = ['OBJECTID', 'ID', 'BLOCKTYPE', 'BLOCKNAME', 'YYYYMM', 'EPSGCode']


def load_tm2():
    spec = importlib.util.spec_from_file_location('tm2', ROOT/'scripts/tm2.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def members(file):
    with ZipFile(file) as archive:
        result = {}
        for suffix in ['.shp', '.dbf', '.prj']:
            names = [name for name in archive.namelist() if name.lower().endswith(suffix)]
            if len(names) != 1:
                raise ValueError(f'{file.name}: expected one {suffix} member, found {len(names)}')
            result[suffix] = archive.read(names[0])
    return result


def attributes(data, name):
    count, header, size = unpack_from('<IHH', data, 4)
    fields, offset = {}, 1
    for index in range(32, header-1, 32):
        width = data[index+16]
        fields[data[index:index+11].split(b'\0')[0].decode()] = slice(offset, offset+width)
        offset += width
    if list(fields) != FIELDS:
        raise ValueError(f'{name}: unexpected fields {list(fields)}')
    for index in range(count):
        row = data[header+index*size:header+(index+1)*size]
        if row[:1] != b' ':
            raise ValueError(f'{name}: deleted record {index+1}')
        yield {key: row[part].decode('utf8').strip(' \0') for key, part in fields.items()}


def polygons(data, name):
    offset = 100
    while offset < len(data):
        _, words = unpack('>ii', data[offset:offset+8])
        body = data[offset+8:offset+8+2*words]
        offset += 8+2*words
        # 5, 15 and 25 are Polygon, PolygonZ and PolygonM. Only x and y are used.
        if unpack_from('<i', body)[0] not in (5, 15, 25):
            raise ValueError(f'{name}: unsupported or empty geometry')
        parts, points = unpack_from('<ii', body, 36)
        starts = [*unpack_from(f'<{parts}i', body, 44), points]
        values = unpack_from(f'<{2*points}d', body, 44+4*parts)
        vertices = list(zip(values[::2], values[1::2]))
        yield [vertices[start:end] for start, end in zip(starts, starts[1:])]


def extract(config, cache):
    tm2 = load_tm2()
    extents = []
    for source in config['files']:
        file = cache/source['cacheDirectory']/source['filename']
        if not file.is_file():
            raise ValueError(f'Missing {file}: download {source["url"]}')
        if hashlib.sha256(file.read_bytes()).hexdigest() != source['sha256']:
            raise ValueError(f'SHA-256 mismatch: {file}')
        epsg, meridian = PROJECTIONS[source['zone']]
        parts = members(file)
        projection = parts['.prj'].decode('utf8')
        if not re.search(rf'PARAMETER\["Central_Meridian",{meridian}\]', projection, re.I) or 'TWD' not in projection:
            raise ValueError(f'{file.name}: unexpected projection')
        rows = list(attributes(parts['.dbf'], file.name))
        shapes = list(polygons(parts['.shp'], file.name))
        if len(rows) != len(shapes):
            raise ValueError(f'{file.name}: {len(rows)} attributes for {len(shapes)} shapes')
        for row, rings in zip(rows, shapes):
            if row['BLOCKTYPE'] != '1' or row['EPSGCode'] != epsg or not row['BLOCKNAME'] \
                    or not re.fullmatch(r'\d{4}(?:0[1-9]|1[0-2])', row['YYYYMM']):
                raise ValueError(f'{file.name}: invalid record {row}')
            if meridian != 121.0:
                rings = [[tm2.from_degrees(*tm2.to_degrees(x, y, meridian), 121.0) for x, y in ring] for ring in rings]
            extents.append({
                'id': f'{source["zone"]}-{row["OBJECTID"]}', 'name': row['BLOCKNAME'], 'surveyed': row['YYYYMM'],
                'rings': [[[round(x, 2), round(y, 2)] for x, y in ring] for ring in rings],
            })
    if len({extent['id'] for extent in extents}) != len(extents):
        raise ValueError('Duplicate extent id')
    return {'formatVersion': 1, 'coordinateReferenceSystem': 'EPSG:3826', 'sources': config, 'extents': extents}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=DEFAULT_DIRECTORY/'sources.json')
    parser.add_argument('--cache-dir', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--output', type=Path, default=DEFAULT_DIRECTORY/'snapshot.json.gz')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    try:
        snapshot = extract(json.loads(args.sources.read_text()), args.cache_dir)
        content = (json.dumps(snapshot, ensure_ascii=False, separators=(',', ':'))+'\n').encode('utf8')
        if args.check:
            # Compare the JSON itself: gzip bytes may differ between zlib builds.
            if not args.output.is_file() or gzip.decompress(args.output.read_bytes()) != content:
                raise ValueError(f'School extent snapshot differs: {args.output}')
        else:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_bytes(gzip.compress(content, 9, mtime=0))
    except (ValueError, KeyError) as error:
        parser.exit(1, str(error)+'\n')
    print(json.dumps({'file': args.output.name, 'count': len(snapshot['extents']),
                      'sha256': hashlib.sha256(args.output.read_bytes()).hexdigest()}))


if __name__ == '__main__':
    main()
