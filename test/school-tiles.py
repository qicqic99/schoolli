import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

audit = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/audit-school-tiles.py'))
Image = audit['Image']


class SchoolTileTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.cache = Path(temp.name)
        self.school = {'code': '094641', 'name': '僑和國小', 'regionCode': '10009090',
                       'level': 'primary', 'site': {'x': 198317, 'y': 2628983.34}}
        self.row, self.col, self.x, self.y, _ = audit['tile_point'](**self.school['site'])
        self.path = self.cache / '15' / str(self.row) / f'{self.col}.json'

    def cache_image(self, image):
        payload = BytesIO()
        image.save(payload, 'PNG')
        data = payload.getvalue()
        audit['write_json'](self.path, {
            'url': f"{audit['BASE']}/15/{self.row}/{self.col}",
            'sha256': sha256(data).hexdigest(), 'fetchedAt': '2026-12-13T00:00:00+00:00',
            'png': base64.b64encode(data).decode()
        })

    def sample(self):
        return audit['sample']([self.school], {'10009090'}, self.cache)['campuses'][0]

    def test_coordinate_and_alpha_cutoff(self):
        self.assertEqual((self.row, self.col), (14156, 27351))
        self.assertLessEqual(abs(self.x - 137), 1)
        self.assertLessEqual(abs(self.y - 31), 1)
        image = Image.new('RGBA', (256, 256))
        image.putpixel((0, 0), (0, 0, 0, 255))
        for alpha, expected in [(99, 'outside'), (100, 'inside')]:
            image.putpixel((self.x, self.y), (180, 80, 0, alpha))
            self.cache_image(image)
            record = self.sample()
            self.assertEqual((record['alpha'], record['status']), (alpha, expected))
            self.assertLess(record['halfPixelDiagonalMeters'], 4)

    def test_missing_blank_opaque_and_corrupt_are_unchecked(self):
        self.assertEqual(self.sample()['reason'], '無快取圖磚')
        self.cache_image(Image.new('RGBA', (256, 256)))
        self.assertEqual(self.sample()['status'], 'unchecked')
        self.cache_image(Image.new('RGB', (256, 256)))
        self.assertEqual(self.sample()['status'], 'unchecked')
        entry = json.loads(self.path.read_text())
        entry['sha256'] = '0' * 64
        audit['write_json'](self.path, entry)
        self.assertIn('SHA', self.sample()['reason'])

    def test_network_failure(self):
        with patch.dict(audit['load_tile'].__globals__, {'urlopen': lambda *a, **k: self.fail_network()}):
            _, mask, error = audit['load_tile'](self.cache, self.row, self.col, online=True, delay=0)
        self.assertIsNone(mask)
        self.assertIn('offline', error)

    @staticmethod
    def fail_network():
        raise OSError('offline')

    def test_distinct_campuses_and_collected_scope(self):
        campus = {'id': 'main', 'name': self.school['name'], 'site': self.school['site']}
        self.school['campuses'] = [campus, {**campus, 'id': 'annex', 'site': None}]
        other = {**self.school, 'regionCode': 'elsewhere'}
        result = audit['sample']([self.school, other], {'10009090'}, self.cache)
        self.assertEqual([r['id'] for r in result['campuses']], ['main', 'annex'])
        self.assertEqual(result['campuses'][1]['reason'], '校區無定位')


if __name__ == '__main__':
    unittest.main()
