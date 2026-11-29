import unittest
from scripts.build_sinchon_phase5 import admission, retained

class Phase5Checks(unittest.TestCase):
    def test_restrictions_take_precedence(self):
        self.assertFalse(retained({"pedestrian_access":"prohibited","verification_status":"verified","osm_tags":{}}))
        self.assertFalse(retained({"pedestrian_access":"yes","osm_tags":{"foot":"no","access":"yes"}}))
        self.assertFalse(retained({"pedestrian_access":"yes","osm_tags":{"access:conditional":"no @ (Mo)"}}))
        self.assertTrue(retained({"pedestrian_access":"yes","osm_tags":{"foot":"yes","access":"private"}}))

    def test_vehicle_centerline_and_indoor_rules(self):
        self.assertEqual(admission({"highway":"residential","sidewalk":"yes"},0)[0],"unconfirmed")
        self.assertEqual(admission({"highway":"corridor","indoor":"yes"},0)[0],"unconfirmed")
        self.assertEqual(admission({"highway":"footway","foot":"no"},0)[0],"prohibited")
        self.assertEqual(admission({"highway":"footway","foot":"yes"},1)[0],"permitted")
