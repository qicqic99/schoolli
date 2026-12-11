"""Extract a pinned official workbook/SHP ZIP into an offline region input.
Run with python3 -I. ZIP members are read as data and never extracted/executed.
"""
from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from
from xml.etree import ElementTree as E
import argparse
import gzip
import hashlib
import io
import json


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


def extract(config, files):
    villages = []
    with ZipFile(files['villages']) as z:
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
            villages.append({'code': field('VILLCODE'), 'name': field('VILLNAME'), 'regionCode': field('TOWNCODE'), 'geometry': geometry([points[a:b] for a, b in zip(starts, starts[1:])])})
    ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    addresses = []
    with ZipFile(files['addresses']) as z:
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
            if values[1] == config['addressRegionCode']:
                addresses.append({'sourceRow': int(row.attrib['r']), **dict(zip(['countyCode', 'regionCode', 'village', 'neighborhood', 'street', 'locality', 'lane', 'alley', 'number', 'x', 'y'], values))})
            row.clear()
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
    output = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=output, compresslevel=9, mtime=0) as stream:
        stream.write(data)
    directory = args.output_dir or args.config.parent
    directory.mkdir(parents=True, exist_ok=True)
    (directory/'input.json.gz').write_bytes(output.getvalue())
    manifest = {'formatVersion': 1, 'file': 'input.json.gz', 'compression': {'format': 'gzip', 'level': 9, 'mtime': 0, 'filename': ''}, 'sha256': hashlib.sha256(output.getvalue()).hexdigest(), 'bytes': len(output.getvalue())}
    (directory/'input-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
    print(json.dumps(manifest))


if __name__ == '__main__':
    main()
