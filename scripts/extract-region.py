"""Extract pinned official address and village sources into an offline region input.
Run with python3 -I. ZIP members are read as data and never extracted/executed.
"""
from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from
from xml.etree import ElementTree as E
import argparse
import csv
import hashlib
import runpy
import json


ADDRESS_FIELDS = (
    'countyCode', 'regionCode', 'village', 'neighborhood', 'street',
    'locality', 'lane', 'alley', 'number', 'x', 'y',
)
ADDRESS_CSV_HEADER = [
    '省市縣市代碼', '鄉鎮市區代碼', '村里', '鄰', '街路段', '地區',
    '巷', '弄', '號', '橫座標', '縱座標',
]


def contains(point, ring):
    x, y = point
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
            inside = not inside
    return inside


def geometry(rings):
    # SHP parts are rings; containment depth identifies shells and holes,
    # independently of the producer's winding order.
    parents = [[j for j, other in enumerate(rings) if j != i and contains(ring[0], other)] for i, ring in enumerate(rings)]
    shells = [i for i in range(len(rings)) if len(parents[i]) % 2 == 0]
    polygons = [[rings[i]] + [rings[j] for j in range(len(rings)) if i in parents[j] and len(parents[j]) == len(parents[i])+1] for i in shells]
    return {"type": "Polygon", "coordinates": polygons[0]} if len(polygons) == 1 else {"type": "MultiPolygon", "coordinates": polygons}


def extract_villages(config, file):
    villages = []
    with ZipFile(file) as z:
        version = config['sources']['villages']['version']
        db, shp, shx = (z.read(version + ext) for ext in ('.dbf', '.shp', '.shx'))
        n, header, size = unpack_from('<IHH', db, 4)
        fields, k = {}, 1
        for j in range(32, header-1, 32):
            width = db[j+16]
            fields[db[j:j+11].split(b'\0')[0].decode()] = slice(k, k+width)
            k += width
        for i in range(n):
            record = db[header+i*size:header+(i+1)*size]
            def field(name): return record[fields[name]].decode('utf8').strip()
            if field('TOWNCODE') != config['region']['code']:
                continue
            pos = unpack_from('>i', shx, 100+8*i)[0]*2+8
            parts, count = unpack_from('<ii', shp, pos+36)
            starts = list(unpack_from('<'+'i'*parts, shp, pos+44)) + [count]
            points = [unpack_from('<dd', shp, pos+44+parts*4+16*j) for j in range(count)]
            village = {'code': field('VILLCODE'), 'name': field('VILLNAME'), 'regionCode': field('TOWNCODE'), 'geometry': geometry([points[a:b] for a, b in zip(starts, starts[1:])])}
            if not village['name']:
                village['note'] = field('NOTE')
            villages.append(village)
    return villages


def extract_csv_addresses(file, region_code):
    addresses = []
    with file.open(encoding='utf-8-sig', newline='') as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows, None) != ADDRESS_CSV_HEADER:
            raise ValueError(f'{file.name}: unexpected address CSV header')
        source_row = rows.line_num + 1
        for values in rows:
            if len(values) != len(ADDRESS_FIELDS):
                raise ValueError(f'{file.name}:{source_row}: expected {len(ADDRESS_FIELDS)} address columns')
            if values[1] == region_code:
                addresses.append({'sourceRow': source_row, **dict(zip(ADDRESS_FIELDS, values))})
            source_row = rows.line_num + 1
    return addresses


def extract_xlsx_addresses(file, region_code):
    ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    addresses = []
    with ZipFile(file) as z:
        strings = [''.join(t.text or '' for t in el.iter(ns+'t')) for el in E.fromstring(z.read('xl/sharedStrings.xml'))]
        for _, row in E.iterparse(z.open('xl/worksheets/sheet1.xml'), events=('end',)):
            if row.tag != ns+'row':
                continue
            values = ['']*11
            for cell in row.findall(ns+'c'):
                column = cell.attrib['r'].rstrip('0123456789')
                if len(column) != 1 or not 'A' <= column <= 'K':
                    continue
                val = cell.findtext(ns+'v', '')
                values[ord(column)-65] = strings[int(val)] if cell.get('t') == 's' and val else val
            if values[1] == region_code:
                addresses.append({'sourceRow': int(row.attrib['r']), **dict(zip(ADDRESS_FIELDS, values))})
            row.clear()
    return addresses


def extract(config, files):
    villages = extract_villages(config, files['villages'])
    address_file = files['addresses']
    suffix = address_file.suffix.lower()
    if suffix == '.csv':
        addresses = extract_csv_addresses(address_file, config['addressRegionCode'])
    elif suffix == '.xlsx':
        addresses = extract_xlsx_addresses(address_file, config['addressRegionCode'])
    else:
        raise ValueError(f'{address_file.name}: unsupported address source format')
    return {'formatVersion': 1, 'config': {k: v for k, v in config.items() if k != 'sources'}, 'sources': {k: {f: v for f, v in source.items() if f != 'cacheDirectory'} for k, source in config['sources'].items()}, 'villages': villages, 'addresses': addresses}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    parser.add_argument('--cache-dir', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--output-dir', type=Path)
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding='utf8'))
    files = {k: args.cache_dir/source['cacheDirectory']/source['filename'] for k, source in config['sources'].items()}
    errors = []
    for key, file in files.items():
        source = config['sources'][key]
        if not file.is_file():
            errors.append(f"Missing {source['filename']}: download {source['url']} into {file.parent}")
        elif hashlib.sha256(file.read_bytes()).hexdigest() != source['sha256']:
            errors.append(f"SHA-256 mismatch: {source['filename']}")
    if errors:
        parser.exit(1, '\n'.join(errors)+'\n')
    data = json.dumps(extract(config, files), ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf8')
    write_snapshot = runpy.run_path(str(Path(__file__).with_name('normalized-snapshot.py')))['write_snapshot']
    manifest = write_snapshot(args.output_dir or args.config.parent, data)
    print(json.dumps(manifest))


if __name__ == '__main__':
    main()
