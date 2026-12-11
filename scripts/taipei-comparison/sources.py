"""Read hash-pinned official CSV/SHP files as data, never extract ZIP members.

Run entry points with Python -I. No downloaded code is imported or executed.
"""
from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from
import hashlib
import json

HERE = Path(__file__).resolve().parent
RAW_CACHE = Path.home()/'.cache/taiwan-school-district-map/raw'
WORK_CACHE = Path.home()/'.cache/taiwan-school-district-map/taipei-comparison'


def verified_sources(cache=RAW_CACHE):
    sources = json.loads((HERE/'sources.json').read_text())
    files = {}
    for key, source in sources.items():
        file = cache/source['cacheDirectory']/source['filename']
        if not file.is_file():
            raise ValueError(f"Download {source['url']} to {file}")
        if hashlib.sha256(file.read_bytes()).hexdigest() != source['sha256']:
            raise ValueError(f'SHA-256 mismatch: {file}')
        files[key] = file
    return sources, files


def shp_records(file, stem):
    """Yield DBF properties and SHP rings without executing or extracting files."""
    with ZipFile(file) as archive:
        db, shp, shx = (archive.read(stem+ext) for ext in ('.dbf','.shp','.shx'))
    n, header, size = unpack_from('<IHH', db, 4)
    fields, offset = {}, 1
    for j in range(32, header-1, 32):
        width = db[j+16]
        fields[db[j:j+11].split(b'\0')[0].decode()] = slice(offset, offset+width)
        offset += width
    for i in range(n):
        record = db[header+i*size:header+(i+1)*size]
        if record[0:1] == b'*':
            raise ValueError(f'{stem}: deleted DBF row {i+1}')
        properties = {name: record[span].decode('utf8').strip() for name, span in fields.items()}
        pos = unpack_from('>i', shx, 100+8*i)[0]*2+8
        if unpack_from('<i', shp, pos)[0] != 5:
            raise ValueError(f'{stem}: expected polygon row {i+1}')
        parts, count = unpack_from('<ii', shp, pos+36)
        starts = list(unpack_from('<'+'i'*parts, shp, pos+44))+[count]
        points = [unpack_from('<dd', shp, pos+44+parts*4+16*j) for j in range(count)]
        yield i+1, properties, [points[a:b] for a,b in zip(starts,starts[1:])]


def load_module(name, path):
    # Explicit repository paths work under -I without adding arbitrary CWD imports.
    import importlib.util
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


geometry = load_module('extract_region', HERE.parent/'extract-region.py').geometry
