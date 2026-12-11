"""Synthetic source files exercise the report's official-unit input contract."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import importlib.util
import struct
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('report', ROOT/'scripts/taipei-comparison/report.py')
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


def official_file(directory):
    columns = ['LIE_CODE', 'LIE_NAME', 'SECT_CODE', 'SECT_NAME', 'SDFNAME', 'LI_NO', 'SDFKEY']
    rows = [
        ['6300100001', '成功里', '6300100', '甲區', '成功里1鄰', '001', 'ok'],
        ['6300100002', '缺漏里', '6300100', '甲區', '缺漏里1鄰', '001', 'missing'],
        ['6300100003', '多義里', '6300100', '甲區', '多義里1鄰', '001', 'ambiguous'],
    ]
    width = 32
    header_size, record_size = 32+32*len(columns)+1, 1+width*len(columns)
    dbf = bytearray(header_size)
    struct.pack_into('<IHH', dbf, 4, len(rows), header_size, record_size)
    for index, column in enumerate(columns):
        start = 32+32*index
        dbf[start:start+len(column)] = column.encode()
        dbf[start+11], dbf[start+16] = ord('C'), width
    dbf[-1] = 13
    shp, shx = bytearray(100), bytearray(100)
    for index, row in enumerate(rows):
        dbf += b' '+b''.join(value.encode().ljust(width, b' ') for value in row)
        points = [(index*2, 0), (index*2+1, 0), (index*2+1, 1), (index*2, 1), (index*2, 0)]
        record = bytearray(48+16*len(points))
        struct.pack_into('<i', record, 0, 5)
        struct.pack_into('<ii', record, 36, 1, len(points))
        for point_index, point in enumerate(points):
            struct.pack_into('<dd', record, 48+16*point_index, *point)
        shx += struct.pack('>ii', len(shp)//2, len(record)//2)
        shp += struct.pack('>ii', index+1, len(record)//2)+record
    file = directory/'official.zip'
    with ZipFile(file, 'w') as archive:
        for extension, content in [('.dbf', dbf), ('.shp', shp), ('.shx', shx)]:
            archive.writestr('G97_A_CALIN_P'+extension, content)
    return file


class CrosswalkTests(unittest.TestCase):
    def test_unmatched_and_ambiguous_rows_are_exceptions_excluded_from_comparison(self):
        villages = [
            {'TOWNNAME': '甲區', 'VILLNAME': '成功里', 'VILLCODE': '63000010001', 'TOWNCODE': '63000010'},
            {'TOWNNAME': '甲區', 'VILLNAME': '多義里', 'VILLCODE': '63000010003', 'TOWNCODE': '63000010'},
            {'TOWNNAME': '甲區', 'VILLNAME': '多義里', 'VILLCODE': '63000010004', 'TOWNCODE': '63000010'},
        ]
        with TemporaryDirectory() as temp:
            units, crosswalk, exceptions, counts = report.official_units(
                {'neighborhoods': official_file(Path(temp))}, {}, villages)
        self.assertEqual([unit['members'] for unit in units], [['63000010001:1']])
        self.assertEqual([row['officialVillageCode'] for row in crosswalk], ['6300100001'])
        self.assertEqual([row['sourceRow'] for row in exceptions['crosswalkUnmatched']], [2])
        self.assertEqual([row['sourceRow'] for row in exceptions['crosswalkAmbiguous']], [3])
        self.assertEqual(exceptions['crosswalkAmbiguous'][0]['candidateVillageCodes'], ['63000010003', '63000010004'])
        self.assertEqual(counts['records'], 3)
        self.assertEqual(counts['rawKeys'], 3)
        self.assertEqual(counts['units'], 1)


if __name__ == '__main__':
    unittest.main()
