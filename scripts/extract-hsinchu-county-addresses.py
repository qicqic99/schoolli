"""新竹縣 1150305 門牌 JSON。sourceRow 為陣列序號（從 1 起）。"""
import argparse
import gzip
import hashlib
import json
import runpy
import tempfile
import sys
import unicodedata

sys.dont_write_bytecode = True
from pathlib import Path

HERE = Path(__file__).resolve().parent
load = runpy.run_path(str(HERE / 'python-module.py'))['load_module']
region = load('region', HERE / 'extract-region.py')
snapshot = load('snapshot', HERE / 'normalized-snapshot.py')
LICENSE = '政府資料開放授權條款-第1版'
ADDRESS = dict(filename='source.json', cacheDirectory='hsinchu-county-json',
               url='https://ws.hsinchu.gov.tw/001/Upload/1/opendata/8774/2663/03e34b18-f513-46f5-a561-6940cac83712.json',
               catalogUrl='https://data.gov.tw/dataset/172380', downloadDate='2026-12-14',
               date='2026-03-05', version='1150305產製，目錄更新 2026-05-06',
               sha256='06842e70289f93abeedebadc4487191946443892b07084adc4e976abf70bb376', license=LICENSE)
ALIASES = {'10004020': ('上\ue397里', '上舘里', 63), '10004090': ('水？村', '水磜村', 1)}


# 已核對的名錄與門牌列。限段號、同名地區或村鄰號可唯一核對者。
SITE_ROWS = {
    '044636': 24634, '044626': 105302, '044649': 241472, '044663': 248050,
    '044519': 257647, '044524': 258625, '044666': 258390, '044667': 258709,
    '044668': 258832, '044669': 259377, '044670': 261009, '044671': 259824,
    '044672': 259876, '044673': 259932, '044674': 260005,
}


def site_mappings(rows, schools):
    by_row = {r['sourceRow']: r for r in rows}
    mappings = []
    for code, index in SITE_ROWS.items():
        if index not in by_row:
            continue
        row, school = by_row[index], schools[code]
        text = ''.join(row[k] for k in ('street', 'locality', 'lane', 'alley', 'number'))
        reason = '名錄略去地區，依村里及鄰號（如有）核對同號唯一門牌。'
        if code == '044636':
            reason = '名錄鳳岡路3段對應門牌鳳岡路三段，大義里200號。'
        elif code == '044519':
            reason = '名錄將十鄰置於街名後方，峨眉街54號唯一門牌登記於第10鄰。'
        elif code == '044674':
            reason = '斯馬庫斯17號有兩處，名錄秀巒村8鄰只符合來源260005，排除玉峰村14鄰。'
        mappings.append(dict(schoolCode=code, level=school['level'], directoryAddress=school['address'],
                             address=unicodedata.normalize('NFKC', text), reason=reason,
                             expectedCount=2 if code == '044674' else 1, sourceRows=[index]))
    return mappings


def verified(cache, source):
    path = cache / source['cacheDirectory'] / source['filename']
    if hashlib.sha256(path.read_bytes()).hexdigest() != source['sha256']:
        raise ValueError(f'{path}: SHA-256 mismatch')
    return path


def main(args):
    admin = json.loads(gzip.decompress((HERE.parent / 'data/administration/input.json.gz').read_bytes()))
    regions = {r['code']: r['name'] for r in admin['regions'] if r['countyCode'] == '10004'}
    boundary = dict(admin['sources']['villages'], license=LICENSE)
    if boundary['version'] != 'VILLAGE_NLSC_1151126' or len(regions) != 13:
        raise ValueError('請重新核對行政區與村里版本')
    village_file = verified(args.raw, boundary)
    groups = {code: [] for code in regions}
    header = '省市縣市代碼 鄉鎮市區代碼 村里 鄰 街或路段 地區 巷 弄 號 橫座標 縱座標'.split()
    for i, row in enumerate(json.loads(verified(args.raw, ADDRESS).read_bytes()), 1):
        if list(row) != header or not all(isinstance(v, str) for v in row.values()) or row[header[0]] != '10004':
            raise ValueError(f'門牌來源第 {i} 筆欄位錯誤')
        groups[row[header[1]] + '0'].append(dict(sourceRow=i, **dict(zip(region.ADDRESS_FIELDS, row.values()))))

    directory = json.loads((args.data_root / 'school-directory/moe-115/snapshot.json').read_bytes())
    schools = {s['code']: s for s in directory['schools'] if s['countyCode'] == '10004'}
    for code, name in regions.items():
        config = dict(region=dict(code=code, name=name, countyCode='10004', countyName='新竹縣'),
                      addressRegionCode=code[:-1], coordinateReferenceSystem='EPSG:3826', aliases=[])
        if code in ALIASES:
            source, target, count = ALIASES[code]
            config['aliases'].append({'from': source, 'to': target, 'expectedCount': count,
                                      'reason': ('來源私用字，竹東鎮上舘里63筆中61筆在界內。' if code == '10004020'
                                                 else '缺字。北埔鄉面盆寮其餘46筆均登記水磜村，同鄰同本號可核對；本筆界外。')})
        mappings = site_mappings(groups[code], schools)
        if mappings:
            config['schoolAddressMappings'] = mappings
        sources = dict(addresses=ADDRESS, villages=boundary)
        full = dict(config, sources=sources)
        payload = dict(formatVersion=1, config=config,
                       sources={k: {f: v for f, v in s.items() if f != 'cacheDirectory'} for k, s in sources.items()},
                       villages=region.extract_villages(full, village_file), addresses=groups[code])
        directory = args.data_root / 'regions' / code
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) if args.check else directory
            snapshot.write_snapshot(out, json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode())
            (out / 'config.json').write_text(json.dumps(full, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
            if args.check:
                for file in out.iterdir():
                    if file.read_bytes() != (directory / file.name).read_bytes():
                        raise ValueError(f'{directory / file.name} differs')
        print(code, name, len(payload['villages']), len(groups[code]))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--data-root', type=Path, default=HERE.parent/'data')
    parser.add_argument('--check', action='store_true')
    main(parser.parse_args())
