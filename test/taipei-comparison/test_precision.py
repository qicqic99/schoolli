"""The authorized precision operation follows clipping and never changes inputs."""
import importlib.util
from pathlib import Path
import unittest
from shapely.geometry import Polygon, box
from shapely.errors import GEOSException

spec = importlib.util.spec_from_file_location('geometry',Path(__file__).resolve().parents[2]/'scripts/taipei-comparison/geometry.py')
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)

class PrecisionTests(unittest.TestCase):
    def test_original_mask_clips_before_uniform_precision(self):
        raw = box(0,0,1,1)
        before = raw.wkb
        mask = box(0,0,.3333333,1)
        clipped, normalized = g.clip_and_normalize(raw,mask)
        self.assertEqual(clipped.area,.3333333)
        self.assertEqual(normalized.area,.333333)
        self.assertEqual(raw.wkb,before)
        self.assertEqual(mask.area,.3333333)

    def test_invalid_overlay_fails_without_unapproved_repair(self):
        raw = Polygon([(0,0),(4,4),(0,4),(4,0)])
        with self.assertRaises((GEOSException, ValueError)):
            g.clip_and_normalize(raw,box(0,0,4,4))

    def test_recorded_taipei_cell_retains_evidence_and_clips_to_valid_geometry(self):
        import json
        from shapely.geometry import MultiPolygon
        row = json.loads((Path(__file__).parent/'invalid-raw-cell.json').read_text())[0]
        point, compact = row['point'], row['point']['cell']
        raw = Polygon([(point['x']+compact[i]/100,point['y']+compact[i+1]/100)
                       for i in range(0,len(compact),2)])
        mask = MultiPolygon([Polygon(p[0],p[1:]) for p in row['builderVillageMask']])
        self.assertFalse(raw.is_valid)
        clipped, normalized = g.clip_and_normalize(raw,mask)
        self.assertTrue(clipped.is_valid)
        self.assertTrue(normalized.is_valid)
        self.assertAlmostEqual(clipped.area,234.62786435852829,places=8)
        self.assertAlmostEqual(normalized.area,234.62785867794705,places=8)

if __name__ == '__main__': unittest.main()
