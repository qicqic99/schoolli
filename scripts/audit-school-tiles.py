"""Sample NLSC SCHOOL tiles at collected campus points, with a verified offline cache."""
import argparse
import base64
from collections import Counter
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
import math
from pathlib import Path
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from PIL import Image
from pyproj import Transformer

ZOOM = 15
SIZE = 256
ALPHA = 100
WORLD = 2 * math.pi * 6378137
RESOLUTION = WORLD / (SIZE * 2**ZOOM)
TO_MERCATOR = Transformer.from_crs(3826, 3857, always_xy=True)
BASE = 'https://wmts.nlsc.gov.tw/wmts/SCHOOL/default/GoogleMapsCompatible'


def tile_point(x, y):
    east, north = TO_MERCATOR.transform(x, y, errcheck=True)
    u, v = (WORLD / 2 + east) / RESOLUTION, (WORLD / 2 - north) / RESOLUTION
    px, py = math.floor(u), math.floor(v)
    ground_resolution = RESOLUTION / math.cosh(north / 6378137)
    return py // SIZE, px // SIZE, px % SIZE, py % SIZE, ground_resolution


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf8', dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        try:
            json.dump(obj, out, ensure_ascii=False, indent=2, allow_nan=False)
            out.write('\n')
            out.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def decode(data):
    with Image.open(BytesIO(data)) as image:
        if image.format != 'PNG' or image.size != (SIZE, SIZE):
            raise ValueError('圖磚格式或尺寸不符')
        if 'A' not in image.getbands() and 'transparency' not in image.info:
            raise ValueError('圖磚缺少透明度通道')
        return image.convert('RGBA').getchannel('A')


def load_tile(cache, row, col, online, delay):
    path = cache / str(ZOOM) / str(row) / f'{col}.json'
    url = f'{BASE}/{ZOOM}/{row}/{col}'
    info = {'url': url}
    try:
        if path.exists():
            cached = json.loads(path.read_text())
            info.update({k: cached[k] for k in ('fetchedAt', 'sha256')})
            data = base64.b64decode(cached['png'], validate=True)
            if cached['url'] != url or hashlib.sha256(data).hexdigest() != cached['sha256']:
                raise ValueError('快取網址或 SHA-256 不符')
            mask = decode(data)
        elif online:
            time.sleep(delay)
            with urlopen(Request(url, headers={'User-Agent': 'taiwan-school-district-map/1.0'}), timeout=12) as resp:
                data = resp.read(2**20 + 1)
            if len(data) > 2**20:
                raise ValueError('超過圖磚大小限制')
            mask = decode(data)
            info.update(fetchedAt=datetime.now(timezone.utc).isoformat(), sha256=hashlib.sha256(data).hexdigest())
            write_json(path, {**info, 'png': base64.b64encode(data).decode('ascii')})
        else:
            return info, None, '無快取圖磚'
        if mask.getextrema()[1] < ALPHA:
            return info, None, '整張圖磚無可辨識校園色塊'
        return info, mask, None
    except (OSError, URLError, ValueError, KeyError, TypeError) as exc:
        return info, None, str(exc)


def sample(schools, regions, cache, online=False, delay=0.2):
    tiles, records = {}, []
    for school in schools:
        if school['regionCode'] not in regions:
            continue
        campuses = school.get('campuses', [{'id': 'main', 'name': school['name'], 'site': school['site']}])
        for campus in campuses:
            record = {'schoolCode': school['code'], 'level': school['level'], 'id': campus['id'],
                      'name': campus['name'], 'status': 'unchecked'}
            records.append(record)
            site = campus.get('site')
            if not site:
                record['reason'] = '校區無定位'
                continue
            row, col, px, py, resolution = tile_point(site['x'], site['y'])
            key = f'{ZOOM}/{row}/{col}'
            if key not in tiles:
                tiles[key] = load_tile(cache, row, col, online, delay)
            _, mask, error = tiles[key]
            record.update(x=site['x'], y=site['y'], tile=key, pixel=[px, py],
                          groundMetersPerPixel=round(resolution, 6),
                          halfPixelDiagonalMeters=round(resolution / math.sqrt(2), 6))
            if error:
                record['reason'] = error
            else:
                alpha = mask.getpixel((px, py))
                record.update(alpha=alpha, status='inside' if alpha >= ALPHA else 'outside')
    return {'formatVersion': 1, 'layer': 'SCHOOL', 'source': BASE, 'zoom': ZOOM,
            'sourceCrs': 'EPSG:3826', 'tileCrs': 'EPSG:3857', 'tileMatrixSet': 'GoogleMapsCompatible',
            'sample': {'tilePixels': SIZE, 'alphaThreshold': ALPHA, 'pixelSelection': 'floor',
                       'resolutionMercatorMetersPerPixel': RESOLUTION},
            'counts': dict(Counter(r['status'] for r in records)), 'campuses': records,
            'tiles': {key: info if not error else {**info, 'reason': error}
                      for key, (info, _, error) in sorted(tiles.items())}}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--dist', type=Path, default=Path('dist'))
    cli.add_argument('--cache', type=Path, default=Path.home() / '.cache/taiwan-school-district-map/SCHOOL')
    cli.add_argument('--output', type=Path, default=Path('.build/school-audit/school-tiles.json'))
    cli.add_argument('--online', action='store_true', help='download missing tiles')
    args = cli.parse_args()
    schools_bytes = (args.dist / 'schools.json').read_bytes()
    coverage_bytes = (args.dist / 'coverage.json').read_bytes()
    coverage = json.loads(coverage_bytes)
    regions = {r['code'] for r in coverage['regions'] if r['status'] == 'collected'}
    result = sample(json.loads(schools_bytes)['schools'], regions, args.cache, args.online)
    result['inputSha256'] = {'schools': hashlib.sha256(schools_bytes).hexdigest(),
                             'coverage': hashlib.sha256(coverage_bytes).hexdigest()}
    write_json(args.output, result)
    print(json.dumps({'output': str(args.output), 'counts': result['counts'], 'tiles': len(result['tiles'])}))


if __name__ == '__main__':
    main()
