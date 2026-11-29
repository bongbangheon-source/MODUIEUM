import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build_sinchon_phase12 import matching_way_pair, published_facts


class Phase12MatchingTest(unittest.TestCase):
    def test_adjacent_identity_and_coordinates_are_both_required(self):
        way = {"nodes":[7, 8], "geometry":[{"lon":126.9,"lat":37.5},{"lon":126.91,"lat":37.51}]}
        geo = [[126.9,37.5],[126.91,37.51]]
        self.assertTrue(matching_way_pair(way, [7,8], geo))
        self.assertTrue(matching_way_pair(way, [8,7], geo[::-1]))
        self.assertFalse(matching_way_pair(way, [70,80], geo))
        self.assertFalse(matching_way_pair(way, [7,8], [[126.9,37.50001],geo[1]]))

    def test_publication_and_conflict_do_not_claim_a_field_observation(self):
        obj = {"type":"way","id":7,"timestamp":"2026-01-01","tags":{"incline":"10%","width":"4","width:effective":"1"}}
        facts = published_facts(obj, {"incline":"5%"}, "2026-01-02")
        self.assertEqual({f["tag"] for f in facts}, {"incline","width:effective"})
        slope = next(f for f in facts if f["tag"] == "incline")
        self.assertTrue(slope["rawConflict"])
        self.assertIsNone(slope["observedAt"])
        self.assertEqual(slope["evidenceLevel"], "documented")