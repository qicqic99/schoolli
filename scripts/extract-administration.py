"""Extract pinned NLSC administrative snapshots; invoke with python3 -I."""
from pathlib import Path
import argparse
import json
import runpy
from zipfile import ZipFile
from struct import unpack_from

ROOT = Path(__file__).resolve().parents[1]
verified_file = runpy.run_path(str(ROOT/'scripts/extract-school-directory.py'))['verified_file']

geometry = runpy.run_path(str(ROOT/'scripts/extract-region.py'))['geometry']
write_snapshot = runpy.run_path(str(ROOT/'scripts/normalized-snapshot.py'))['write_snapshot']

def simplify(points, tolerance=0.002):
    # Deterministic Douglas-Peucker for overview only (~200 m); region boundaries
    # used for address analysis remain untouched in each region package.
    if len(points) < 3:
        return points
    a, b = points[0], points[-1]
    dx, dy = b[0]-a[0], b[1]-a[1]
    length = dx*dx+dy*dy
    best, index = -1, 0
    for i, point in enumerate(points[1:-1], 1):
        t = max(0, min(1, ((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)) if length else 0
        distance = (point[0]-a[0]-t*dx)**2+(point[1]-a[1]-t*dy)**2
        if distance > best:
            best, index = distance, i
    if best > tolerance*tolerance:
        return simplify(points[:index+1], tolerance)[:-1]+simplify(points[index:], tolerance)
    return [a, b]

def extract_layer(file, source, kind):
    prefix = {'counties':'COUNTY', 'regions':'TOWN', 'villages':'VILL'}[kind]
    result = []
    with ZipFile(file) as archive:
        db = archive.read(source['version']+'.dbf')
        count, header, size = unpack_from('<IHH', db, 4)
        fields, offset = {}, 1
        for i in range(32, header-1, 32):
            width = db[i+16]
            fields[db[i:i+11].split(b'\0')[0].decode()] = slice(offset, offset+width)
            offset += width
        shp, shx = (archive.read(source['version']+ext) for ext in ['.shp','.shx'])
        for i in range(count):
            row = db[header+i*size:header+(i+1)*size]
            def field(name): return row[fields[name]].decode('utf8').strip()
            item = {'code': field(prefix+'CODE'), 'name': field(prefix+'NAME')}
            if kind != 'counties': item['countyCode'] = field('COUNTYCODE')
            if kind == 'villages': item['regionCode'] = field('TOWNCODE')
            pos = unpack_from('>i', shx, 100+8*i)[0]*2+8
            parts, n = unpack_from('<ii', shp, pos+36)
            starts = list(unpack_from('<'+'i'*parts, shp, pos+44))+[n]
            points = [unpack_from('<dd', shp, pos+44+parts*4+16*j) for j in range(n)]
            original = geometry([points[a:b] for a,b in zip(starts, starts[1:])])
            polygons = [original['coordinates']] if original['type']=='Polygon' else original['coordinates']
            for polygon in polygons:
                for j, ring in enumerate(polygon):
                    tolerance = 0.002
                    reduced = simplify(ring, tolerance)
                    while len(reduced)<4 and tolerance>1e-12:
                        tolerance /= 2
                        reduced = simplify(ring, tolerance)
                    polygon[j] = [[round(x, 7), round(y, 7)] for x,y in reduced]
            item['geometry'] = original
            result.append(item)
    codes = [item['code'] for item in result]
    if len(set(codes)) != len(codes): raise ValueError(f'Duplicate {kind} code')
    return sorted(result, key=lambda item:item['code'])

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=ROOT/'data/administration/sources.json')
    parser.add_argument('--cache-dir', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--output-dir', type=Path, default=ROOT/'data/administration')
    args = parser.parse_args()
    try:
        config = json.loads(args.sources.read_text())
        files = {key: verified_file(args.cache_dir, source) for key, source in config['sources'].items()}
        data = {'formatVersion':1, 'sources':config['sources'], 'simplification':{'method':'Douglas-Peucker','toleranceDegrees':0.002,'smallRingPolicy':'halve tolerance until at least three vertices remain','decimalPlaces':7}}
        data.update({key:extract_layer(files[key], source, key) for key, source in config['sources'].items()})
        manifest = write_snapshot(args.output_dir, (json.dumps(data, ensure_ascii=False, separators=(',',':'))+'\n').encode())
        print(json.dumps(manifest))
    except ValueError as error:
        parser.exit(1, str(error)+'\n')

if __name__ == '__main__':
    main()
