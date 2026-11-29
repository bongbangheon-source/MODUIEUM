import unittest

from scripts.validate_sinchon_phase3 import fields, index, validate_graph

class Phase3Checks(unittest.TestCase):
    def test_reject_duplicate_or_partial(self):
        item={"type":"node","id":1,"version":2,"timestamp":"2026-11-29T00:00:00Z"}
        with self.assertRaises(ValueError):
            index({"elements":[item,item]})
        with self.assertRaises(ValueError):
            index({"elements":[],"remark":"partial"},allow_empty=True)
        self.assertEqual(index({"elements":[]},allow_empty=True),{})

    def test_relation_serializer_and_orphan(self):
        raw={"members":[{"type":"way","ref":"_fullGeom10","role":"from"}]}
        canonical={"members":[{"type":"way","ref":10,"role":"from"}]}
        self.assertEqual(fields(raw,canonical,"relation"),[])
        with self.assertRaisesRegex(ValueError,"Missing endpoint"):
            validate_graph([{"osm_node_id":"1","longitude":"0","latitude":"0"}],
                           [{"from_node_id":"1","to_node_id":"2","edge_id":"10:0"}])
