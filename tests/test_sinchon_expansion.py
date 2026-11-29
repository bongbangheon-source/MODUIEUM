import unittest
from scripts.build_sinchon_expansion import validate, eligible

class ExpansionChecks(unittest.TestCase):
    def test_reject_partial_and_misaligned(self):
        with self.assertRaises(ValueError):
            validate({"remark":"partial","elements":[]})
        with self.assertRaises(ValueError):
            validate({"elements":[{"type":"way","id":1,"nodes":[1,2],"geometry":[]}]})

    def test_vehicle_roads_require_evidence_and_preserve_legacy(self):
        self.assertFalse(eligible({"id":1,"tags":{"highway":"primary","sidewalk":"yes"}},set()))
        self.assertFalse(eligible({"id":1,"tags":{"highway":"residential"}},set()))
        self.assertTrue(eligible({"id":1,"tags":{"highway":"residential"}},{1}))
        self.assertTrue(eligible({"id":1,"tags":{"highway":"unclassified","foot":"yes"}},set()))
        self.assertFalse(eligible({"id":1,"tags":{"highway":"footway","area":"yes"}},set()))

if __name__=="__main__":
    unittest.main()
