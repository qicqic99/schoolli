"""Derive the MOE directory snapshot from hash-pinned official CSV data.

Run with python3 -I. Downloaded files are data and are never executed/extracted.
"""
from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from
import argparse
import csv
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DIRECTORY = ROOT/'data/school-directory/moe-115'


def verified_file(cache, source):
    file = cache/source['cacheDirectory']/source['filename']
    if not file.is_file():
        raise ValueError(f'Missing {file}: download {source["url"]}')
    if hashlib.sha256(file.read_bytes()).hexdigest() != source['sha256']:
        raise ValueError(f'SHA-256 mismatch: {file}')
    return file


def county_codes(file, version):
    with ZipFile(file) as archive:
        data = archive.read(version+'.dbf')
    count, header, size = unpack_from('<IHH', data, 4)
    fields, offset = {}, 1
    for index in range(32, header-1, 32):
        width = data[index+16]
        fields[data[index:index+11].split(b'\0')[0].decode()] = slice(offset, offset+width)
        offset += width
    result = {}
    for index in range(count):
        row = data[header+index*size:header+(index+1)*size]
        name, code = (row[fields[key]].decode('utf8').strip() for key in ['COUNTYNAME', 'COUNTYCODE'])
        name = name.replace('台', '臺')
        if name in result and result[name] != code:
            raise ValueError(f'Ambiguous county code: {name}')
        result[name] = code
    return result


def extract(config, cache):
    counties = county_codes(verified_file(cache, config['administration']), config['administration']['version'])
    schools = {}
    for source in config['directories']:
        file = verified_file(cache, source)
        with file.open(encoding='utf-8-sig', newline='') as stream:
            for row in csv.DictReader(stream):
                if row['學年度'] != str(config['academicYear']):
                    continue
                county = re.sub(r'^\[\d+\]', '', row['縣市名稱']).replace('台', '臺')
                code = row['代碼']
                if county not in counties or not re.fullmatch(r'\d{6}', code):
                    raise ValueError(f'Invalid MOE identity: {code} / {county}')
                school = {'code': code, 'name': row['學校名稱'], 'level': source['level'],
                          'countyCode': counties[county], 'address': row['地址'], 'directorySource': source['id']}
                key = (code, source['level'])
                if key in schools:
                    raise ValueError(f'Duplicate MOE code/level: {key}')
                schools[key] = school
    return {'formatVersion': 1, 'academicYear': config['academicYear'], 'sources': config,
            'schools': [schools[key] for key in sorted(schools)]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sources', type=Path, default=DEFAULT_DIRECTORY/'sources.json')
    parser.add_argument('--cache-dir', type=Path, default=Path.home()/'.cache/taiwan-school-district-map/raw')
    parser.add_argument('--output', type=Path, default=DEFAULT_DIRECTORY/'snapshot.json')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    try:
        snapshot = extract(json.loads(args.sources.read_text()), args.cache_dir)
        content = (json.dumps(snapshot, ensure_ascii=False, indent=2)+'\n').encode('utf8')
        if args.check:
            if not args.output.is_file() or args.output.read_bytes() != content:
                raise ValueError(f'Directory snapshot differs: {args.output}')
        else:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_bytes(content)
    except (ValueError, KeyError) as error:
        parser.exit(1, str(error)+'\n')
    print(json.dumps({'file': args.output.name, 'count': len(snapshot['schools']),
                      'sha256': hashlib.sha256(content).hexdigest()}))


if __name__ == '__main__':
    main()
