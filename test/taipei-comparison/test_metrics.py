"""Hand-worked metric examples at the comparison API seam."""
import importlib.util
from pathlib import Path
import unittest
from shapely.geometry import box

spec = importlib.util.spec_from_file_location('metrics', Path(__file__).resolve().parents[2]/'scripts/taipei-comparison/metrics.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class ComparisonTests(unittest.TestCase):
    def test_domain_clips_both_sides_to_shared_villages_and_official_union(self):
        result = m.compare([{'id': 'a', 'members': ['v:1'], 'geometry': box(0,0,10,10)}],
                           {'v:1': box(0,0,5,20), 'v:2': box(5,0,8,10)}, box(0,0,10,5))
        self.assertEqual(result['domainArea'], 50)
        self.assertEqual(result['agreementArea'], 25)
        self.assertEqual(result['wrongArea'], 15)
        self.assertEqual(result['uncoveredArea'], 10)
        self.assertEqual(result['estimatedOutsideDomainArea'], 90)
        self.assertEqual(result['units'][0]['iou'], .5)

    def test_multi_coverage_removes_union_once_including_different_estimated_neighbours(self):
        units = [{'id': 'a', 'members': ['v:1'], 'geometry': box(0,0,7,10)},
                 {'id': 'b', 'members': ['v:2'], 'geometry': box(5,0,10,10)}]
        result = m.compare(units, {'v:1': box(0,0,4,10), 'v:2': box(3,0,6,10),
                                   'w:1': box(3,0,4,10)}, box(0,0,10,10))
        self.assertEqual(result['officialMultiCoverageArea'], 20)
        self.assertEqual(result['estimatedMultiCoverageArea'], 10)
        self.assertEqual(result['multiCoverageArea'], 30)
        self.assertEqual(result['domainArea'], 70)
        self.assertEqual(result['agreementArea'], 30)
        self.assertEqual(result['wrongArea'], 10)
        self.assertEqual(result['uncoveredArea'], 30)

    def test_duplicate_keys_and_intersecting_member_lists_merge_transitively(self):
        rows = [{'id': 'a', 'members': ['v:1'], 'geometry': box(0,0,1,1)},
                {'id': 'b', 'members': ['v:1','v:2'], 'geometry': box(1,0,2,1)},
                {'id': 'c', 'members': ['v:2','v:3'], 'geometry': box(2,0,3,1)},
                {'id': 'd', 'members': ['w:1'], 'geometry': box(0,0,1,1)}]
        merged = m.merge_units(rows)
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0]['members'], ['v:1','v:2','v:3'])
        self.assertEqual(merged[0]['geometry'].area, 3)
        self.assertEqual(merged[0]['sourceIds'], ['a','b','c'])

    def test_quartiles_use_nearest_rank_and_empty_denominators_are_null(self):
        self.assertEqual(m.distribution([.9, .2, .7, .1, .5, .3]),
                         {'count': 6, 'min': .1, 'q1': .2, 'median': .3, 'q3': .7, 'max': .9})
        self.assertEqual(m.distribution([]),
                         {'count': 0, 'min': None, 'q1': None, 'median': None, 'q3': None, 'max': None})
        result = m.compare([{'id': 'a', 'members': ['v:1'], 'geometry': box(0,0,1,1)}],
                           {}, box(2,2,3,3))
        self.assertIsNone(result['agreementRate'])
        self.assertIsNone(result['wrongRate'])
        self.assertIsNone(result['uncoveredRate'])
        self.assertIsNone(result['units'][0]['iou'])

    def test_seed_inventory_counts_neighbours_and_keeps_partly_seeded_merged_units(self):
        units = [{'id': 'a', 'members': ['v:1','v:2']},
                 {'id': 'b', 'members': ['v:3']}, {'id': 'c', 'members': ['v:4']}]
        result = m.seed_inventory(units, {'v:1','v:3','v:5'}, {'v:1','v:5'})
        self.assertEqual(result, {'officialWithoutAddresses': ['v:2','v:4'],
            'addressesWithoutSeeds': ['v:3'], 'addressesWithoutOfficial': ['v:5'],
            'missingSeedNeighbors': ['v:2','v:3','v:4'],
            'partiallySeededUnits': ['a'], 'eligibleUnits': ['a']})

    def test_same_official_key_merges_even_when_name_member_lists_disagree(self):
        rows = [{'id':'1','officialKey':'lie/001','members':['v:1'],'geometry':box(0,0,1,1)},
                {'id':'2','officialKey':'lie/001','members':['v:2'],'geometry':box(1,0,2,1)}]
        units = m.merge_units(rows)
        self.assertEqual(len(units),1)
        self.assertEqual(units[0]['members'],['v:1','v:2'])
        self.assertEqual(units[0]['geometry'].area,2)

    def test_iou_prediction_includes_other_official_units_but_excludes_holes(self):
        from shapely.geometry import Polygon
        ring = Polygon([(0,0),(4,0),(4,4),(0,4)],
                       [[(1,1),(3,1),(3,3),(1,3)]])
        units = [{'id':'a','members':['v:1'],'geometry':ring},
                 {'id':'b','members':['v:2'],'geometry':box(4,0,8,4)}]
        result = m.compare(units,{'v:1':box(0,0,6,2),'v:2':box(6,2,8,4)},box(0,0,8,4))
        self.assertEqual(result['domainArea'],28)
        self.assertEqual(result['agreementArea'],10)
        self.assertEqual(result['wrongArea'],4)
        self.assertEqual(result['uncoveredArea'],14)
        self.assertEqual(result['estimatedOutsideDomainArea'],2)
        self.assertEqual([r['iou'] for r in result['units']],[.375,.25])
        self.assertEqual([r['symmetricDifferenceArea'] for r in result['units']],[10,12])

    def test_different_estimated_neighbours_overlap_is_removed_inside_one_merged_unit(self):
        unit = {'id':'a','members':['v:1','v:2'],'geometry':box(0,0,10,10)}
        result = m.compare([unit],{'v:1':box(0,0,6,10),'v:2':box(4,0,10,10)},box(0,0,10,10))
        self.assertEqual(result['officialMultiCoverageArea'],0)
        self.assertEqual(result['estimatedMultiCoverageArea'],20)
        self.assertEqual(result['domainArea'],80)
        self.assertEqual(result['agreementRate'],1)
        self.assertEqual(result['units'][0]['iou'],1)

    def test_districts_partition_citywide_domain_and_expose_foreign_official_fragments(self):
        # Official A crosses the NLSC boundary at x=5. Its last column is
        # administratively foreign to district B, including correct/wrong/blank.
        units = [{'id':'a','members':['v:1'],'districtCode':'A','geometry':box(0,0,6,6)},
                 {'id':'b','members':['w:1'],'districtCode':'B','geometry':box(6,0,10,6)}]
        result = m.compare(units,{'v:1':box(0,0,6,2),'w:1':box(5,2,10,4)},box(0,0,10,6),
                           district_masks={'A':box(0,0,5,6),'B':box(5,0,10,6)})
        for key in ['domainArea','agreementArea','wrongArea','uncoveredArea']:
            self.assertLessEqual(abs(sum(d[key] for d in result['districts'].values())-result[key]),
                                 m.DISTRICT_AREA_TOLERANCE_M2)
        foreign = result['districts']['B']['foreignOfficialFragments']
        self.assertEqual(foreign,{'domainArea':6,'agreementArea':2,'wrongArea':2,'uncoveredArea':2})
        self.assertEqual(result['districts']['A']['domainArea'],30)
        self.assertEqual(result['districts']['B']['domainArea'],30)

    def test_overlapping_district_masks_fail_the_partition_check(self):
        unit = {'id':'a','members':['v:1'],'districtCode':'A','geometry':box(0,0,10,6)}
        with self.assertRaisesRegex(ValueError,'district partition'):
            m.compare([unit],{'v:1':box(0,0,10,6)},box(0,0,10,6),
                      district_masks={'A':box(0,0,6,6),'B':box(5,0,10,6)})

if __name__ == '__main__':
    unittest.main()
