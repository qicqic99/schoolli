"""Extract Taipei inputs per district for the unchanged ticket 01 builder."""
import csv
import json
import re
from pathlib import Path
import importlib.util

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('sources', HERE/'sources.py')
sources_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sources_module)


def select_addresses(rows, exclusions):
    """Keep valid neighbourhoods, allow only exact committed exclusions.

    Reject any unlisted malformed neighbourhood, changed excluded row or unused
    exclusion. Returns retained (sourceRow, original-record) pairs and exclusions.
    """
    expected = {r['sourceRow']: r for r in exclusions}
    kept, dropped = [], []
    for number, row in rows:
        if number in expected:
            if row != expected[number]['record']:
                raise ValueError(f'sourceRow {number}: exclusion record changed')
            dropped.append(expected.pop(number))
        elif not re.fullmatch(r'[0-9]+', row['鄰']) or int(row['鄰']) <= 0:
            raise ValueError(f'sourceRow {number}: unlisted invalid neighbourhood {row["鄰"]!r}')
        else:
            kept.append((number, row))
    if expected:
        raise ValueError(f'unused exclusions: {sorted(expected)}')
    return kept, dropped


def extract(cache, output):
    import gzip
    import hashlib
    from collections import defaultdict
    sources, files = sources_module.verified_sources(cache)
    villages = defaultdict(list)
    district_names = {}
    for _, row, rings in sources_module.shp_records(files['villages'], sources['villages']['version']):
        if row['COUNTYCODE'] != '63000':
            continue
        district_names[row['TOWNCODE']] = row['TOWNNAME']
        villages[row['TOWNCODE']].append({'code': row['VILLCODE'], 'name': row['VILLNAME'],
            'regionCode': row['TOWNCODE'], 'geometry': sources_module.geometry(rings)})
    with files['addresses'].open(encoding='utf-8-sig', newline='') as stream:
        retained, dropped = select_addresses(enumerate(csv.DictReader(stream), 2),
                              json.loads((HERE/'exclusions.json').read_text()))
    grouped = defaultdict(list)
    columns = ['countyCode','regionCode','village','neighborhood','street','locality','lane','alley','number','x','y']
    original = ['省市縣市代碼','鄉鎮市區代碼','村里','鄰','街路段','地區','巷','弄','號','橫座標','縱座標']
    for number, row in retained:
        grouped[row['鄉鎮市區代碼']].append({'sourceRow': number, **{k: row[v] for k,v in zip(columns,original)}})
    if set(grouped) != set(villages):
        raise ValueError('address/village district mismatch')
    manifests = []
    for code in sorted(villages):
        names = {v['name'] for v in villages[code]}
        unmatched = sorted({r['village'] for r in grouped[code]}-names)
        if unmatched:
            raise ValueError(f'{code}: village aliases required for {unmatched}')
        data = {'formatVersion': 1, 'config': {
            'region': {'code': code, 'name': district_names[code], 'countyCode': '63000', 'countyName': '臺北市'},
            'addressRegionCode': code, 'coordinateReferenceSystem': 'EPSG:3826', 'aliases': []},
            'sources': {k: {f:v for f,v in source.items() if f != 'cacheDirectory'} for k,source in sources.items() if k != 'neighborhoods'},
            'villages': sorted(villages[code], key=lambda v:v['code']), 'addresses': grouped[code]}
        content = json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()
        # Fixed gzip header: zero time, empty filename. Keep all normalized inputs outside Git.
        import io
        buffer = io.BytesIO()
        with gzip.GzipFile(filename='', mode='wb', fileobj=buffer, compresslevel=9, mtime=0) as stream:
            stream.write(content)
        compressed = buffer.getvalue()
        directory = output/code
        directory.mkdir(parents=True,exist_ok=True)
        (directory/'input.json.gz').write_bytes(compressed)
        manifest = {'formatVersion':1,'file':'input.json.gz','bytes':len(compressed),
                    'uncompressedBytes':len(content),'sha256':hashlib.sha256(compressed).hexdigest()}
        (directory/'input-manifest.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n')
        manifests.append({'districtCode':code,'name':district_names[code],**manifest})
        print(code, district_names[code], len(grouped[code]), len(compressed), flush=True)
    summary = {'normalizedInputs':manifests,'excludedRecords':dropped}
    (output/'extraction.json').write_text(json.dumps(summary,ensure_ascii=False,sort_keys=True,indent=2)+'\n')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir',type=Path,default=sources_module.RAW_CACHE)
    parser.add_argument('--output-dir',type=Path,default=sources_module.WORK_CACHE)
    args = parser.parse_args()
    extract(args.cache_dir,args.output_dir)
