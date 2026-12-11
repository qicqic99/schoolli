"""Exclusions are exact, reviewed source records, never a general drop rule."""
import importlib.util
from pathlib import Path
import unittest

root = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('extract', root/'scripts/taipei-comparison/extract.py')
e = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e)

class ExtractionTests(unittest.TestCase):
    def test_invalid_neighbourhood_requires_exact_exclusion_and_count(self):
        record = {'鄰': '', '村里': '明興里'}
        excluded = [{'sourceRow': 2, 'record': record}]
        kept, dropped = e.select_addresses([(2, record), (3, {'鄰': '001'})], excluded)
        self.assertEqual(kept, [(3, {'鄰': '001'})])
        self.assertEqual(dropped, excluded)
        for rows in [[(3, record)], [(2, {'鄰': '0', '村里': '明興里'})], [(2, {'鄰': '-1'})], []]:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                e.select_addresses(rows, excluded)

if __name__ == '__main__': unittest.main()
