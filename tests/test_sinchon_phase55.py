import json
import unittest

from scripts.build_sinchon_phase55 import (
    OUTPUT, classify_node, distinct_height, edge_type, intersection, keep_edge,
)
from scripts.build_sinchon_phase5 import OUTPUT as PHASE5

class Phase55(unittest.TestCase):
    def test_sidewalk_geometry_and_permissions(self):
        self.assertEqual(edge_type({"highway":"residential","sidewalk":"yes"}),"shared_street")
        self.assertEqual(edge_type({"highway":"footway","footway":"sidewalk"}),"sidewalk")
        self.assertEqual(edge_type({"highway":"footway","footway":"crossing"}),"crossing")
        self.assertFalse(keep_edge({"walking_admission":"unconfirmed","pedestrian_access":"service_review","osm_tags":{}}))
        self.assertFalse(keep_edge({"walking_admission":"permitted","pedestrian_access":"prohibited","osm_tags":{}}))

    def test_point_types_and_proper_crossing(self):
        self.assertEqual(classify_node({"barrier":"kerb","kerb":"lowered"}),"kerb")
        self.assertEqual(classify_node({"railway":"subway_entrance"}),"entrance")
        self.assertEqual(intersection((0,0),(2,2),(0,2),(2,0)),(1,1))
        self.assertIsNone(intersection((0,0),(2,2),(2,2),(3,2)))
        self.assertTrue(distinct_height({"level": "1;2"}, {"level": "0"}))
        self.assertFalse(distinct_height({"level": "1;2"}, {"level": "2"}))
        self.assertEqual(edge_type({"highway": "footway", "footway": "link"}, ["kerb"]), "curb_connector")
        self.assertEqual(edge_type({"highway": "footway", "footway": "link"}, ["entrance"]), "entrance_connector")

    def test_export_topology_and_diagnostics_are_separate(self):
        def features(folder, name):
            return json.loads((folder / name).read_text(encoding="utf-8"))["features"]

        original = {f["id"]:f for f in features(PHASE5, "walk_network.geojson")}
        nodes = {f["id"]:f for f in features(OUTPUT, "pedestrian_nodes.geojson")}
        edges = features(OUTPUT, "pedestrian_edges.geojson")
        incident = {}
        for edge in edges:
            p = edge["properties"]
            ends = str(p["from_node_id"]), str(p["to_node_id"])
            self.assertEqual(p["pedestrianAccess"], "permitted")
            self.assertEqual(edge["geometry"], original[edge["id"]]["geometry"])
            self.assertEqual(edge["geometry"]["coordinates"], [nodes[n]["geometry"]["coordinates"] for n in ends])
            self.assertEqual(p["wheelchairAccessibility"], original[edge["id"]]["properties"]["wheelchair"])
            for node in ends:
                incident.setdefault(node, set()).add(p["osm_way_id"])
        self.assertNotIn("3404904818", nodes)
        self.assertIn("9958202193", nodes)
        self.assertEqual(len([node for node in nodes.values() if node["properties"]["nodeType"] == "kerb"]), 2)
        evidence = features(OUTPUT, "connection_candidates.geojson")
        self.assertEqual({row["properties"]["type"] for row in evidence}, set("ABCDEF"))
        edge_pairs = {frozenset((str(e["properties"]["from_node_id"]), str(e["properties"]["to_node_id"]))) for e in edges}
        for row in evidence:
            p = row["properties"]
            if p["type"] == "B" and p["status"] == "verified_connection":
                ways = incident[str(p["node_id"])]
                self.assertIn(p["way_id"], ways)
                self.assertGreater(len(ways), 1)
            if p["type"] == "A":
                self.assertNotIn(frozenset((str(p["node_id"]), str(p["target_id"]))), edge_pairs)
            if p["type"] == "E":
                self.assertEqual(p["status"], "rejected_connection")
