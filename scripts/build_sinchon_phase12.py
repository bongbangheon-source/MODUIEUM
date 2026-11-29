"""Build Phase 12 evidence and audit artifacts from archived local inputs."""
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "data/phase1/sinchon-expansion"
OUT = ROOT / "phase12"
TAGS = {"incline":"slope", "width:effective":"width", "width":"width", "surface":"surface",
        "smoothness":"smoothness", "steps":"steps", "step_count":"step_count",
        "wheelchair":"wheelchair", "kerb:height":"kerb", "kerb":"kerb", "tactile_paving":"tactile_paving"}
UNKNOWN = {"", "unknown", "n/a", "none", "unclassified"}


def load(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8-sig"))


def write(name, value):
    OUT.mkdir(exist_ok=True)
    (OUT / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def source_point(point):
    return [point["lon"], point["lat"]]


def matching_way_pair(way, node_ids, geometry):
    nodes, coords = way.get("nodes", []), way.get("geometry", [])
    if len(nodes) != len(coords):
        return False
    for i, pair in enumerate(zip(nodes, nodes[1:])):
        coordinates = [source_point(p) for p in coords[i:i + 2]]
        if ((list(pair) == node_ids and coordinates == geometry) or
                (list(reversed(pair)) == node_ids and list(reversed(coordinates)) == geometry)):
            return True
    return False


def published_facts(obj, tags, collected_at):
    if not obj:
        return []
    values = obj.get("tags", {})
    skip_width = values.get("width:effective") is not None
    return [{"attribute":attribute, "tag":tag, "value":values[tag], "unit":None,
             "sourceId":f"osm:{obj['type']}:{obj['id']}", "sourceType":"osm", "evidenceLevel":"documented",
             "lastUpdatedAt":obj.get("timestamp"), "observedAt":None, "collectedAt":collected_at,
             "verificationMethod":"exact_osm_id_and_geometry",
             "previous":tags.get(tag), "rawConflict":tag in tags and tags[tag] != values[tag]}
            for tag, attribute in TAGS.items() if tag in values and str(values[tag]).lower() not in UNKNOWN
            and (tag != "width" or not skip_width)]


def main():
    old = load("phase10/pedestrian_network_matching.json")
    municipal = load("phase10/candidate_accessibility_graph.json")
    graph = load("phase5_5/pedestrian_edges.geojson")
    points = load("phase5_5/pedestrian_nodes.geojson")
    input_path = "wheelchair-data/raw/OSM-sinchon-accessibility.overpass.json"
    fresh = load(input_path)
    assert not fresh.get("remark"), fresh.get("remark")
    collected = fresh["osm3s"]["timestamp_osm_base"]
    objects = {(obj["type"], obj["id"]):obj for obj in fresh["elements"]}
    node_tags = {str(f["id"]):f["properties"]["tags"] for f in points["features"]}
    by_node = {str(f["id"]):f["geometry"]["coordinates"] for f in points["features"]}
    flags = {link["id"]:link["flags"] for link in municipal["links"]}
    municipal_geometry = {link["id"]:link["geometry"] for link in municipal["links"]}
    existing_pairs = defaultdict(list)
    for feature in graph["features"]:
        p = feature["properties"]
        key = frozenset((str(p["from_node_id"]), str(p["to_node_id"])))
        existing_pairs[key].append(feature)
    old_ids = {str(f["id"]) for f in graph["features"]}
    candidates, rejected, accepted = [], [], []
    for row in old["records"]:
        review = row["status"] == "spatial_review"
        if not review and not row["gradeSeparatedFlag"] and not any(row["osmCandidates"]):
            continue
        status = "probable_connection" if review else "unknown"
        reason = ("two_near_endpoints_without_shared_topology" if review else
                  "grade_separation_requires_level_evidence" if row["gradeSeparatedFlag"] else
                  "missing_municipal_topology_or_osm_endpoint")
        geometry = municipal_geometry[row["municipalLinkId"]]
        pair = frozenset(p["nodeId"] for p in row["osmCandidates"] if p)
        coincident_existing = [str(f["id"]) for f in existing_pairs[pair]
            if geometry in (f["geometry"]["coordinates"], f["geometry"]["coordinates"][::-1])]
        record = {**row, "classification":status, "reason":reason, "admitted":False,
                  "exactExistingOsmSegmentGeometry":coincident_existing,
                  "source":"OA-21208", "flags":flags.get(row["municipalLinkId"], {})}
        candidates.append(record)
        rejected.append({**record, "decision":"excluded_from_candidate_graph"})
    write("pedestrian_connection_candidates", {"baselineSpatialReviewCount":sum(r["status"]=="spatial_review" for r in candidates),
          "exactExistingGeometryRecords":sum(bool(r["exactExistingOsmSegmentGeometry"]) for r in candidates),
          "allMunicipalLinks":len(old["records"]), "classifications":dict(Counter(r["classification"] for r in candidates)),
          "records":candidates})
    write("verified_connections", {"verified_topology":accepted, "documented_connection":[],
          "scope":"cross-dataset edges only; municipal internal links remain separately documented"})
    write("rejected_connections", {"rejectedByVerifiedEvidence":[], "excludedFromGraph":rejected,
          "note":"Exclusion for insufficient evidence does not establish physical impossibility."})

    matches, crosswalks, feet = {}, [], defaultdict(float)
    for f in graph["features"]:
        p, xy = f["properties"], f["geometry"]["coordinates"]
        pair = [p["from_node_id"], p["to_node_id"]]
        way = objects.get(("way", p["osm_way_id"]), {})
        matched = matching_way_pair(way, pair, xy)
        records = published_facts(way, p["osm_tags"], collected) if matched else []
        is_crossing = p.get("edgeType") == "crossing"
        ends = []
        if is_crossing:
            for node_id, point in zip(pair, xy):
                node = objects.get(("node", node_id))
                same = node and source_point(node) == point and by_node.get(str(node_id)) == point
                facts = published_facts(node, node_tags.get(str(node_id), {}), collected) if same else []
                kerbs = [item for item in facts if item["attribute"]=="kerb"]
                records.extend(kerbs)
                ends.append({"osmNodeId":node_id, "facts":kerbs})
            crosswalks.append({"osmEdgeId":str(f["id"]), "segmentEndpoints":ends,
                              "bothCurbEndsVerified":False,
                              "note":"segment endpoints are not necessarily the curb ends of the whole crossing"})
        if records:
            matches[str(f["id"])] = records
            for field in {r["attribute"] for r in records if not r["rawConflict"]}:
                feet[field] += p["distance_m"]
    write("accessibility_attribute_matching", {"snapshotAt":collected, "source":input_path,
          "osmEdges":len(old_ids), "matchedEdges":len(matches), "observationsByEdge":matches})
    write("crosswalk_kerb_assessment", {"osmCrossingSegments":len(crosswalks), "records":crosswalks,
          "municipal":load("phase10/crosswalk_matching.json"),
          "crossDatasetJoinApplied":False})
    write("slope_width_surface_coverage", {"osmGraphMeters":sum(f["properties"]["distance_m"] for f in graph["features"]),
          "nonConflictingRecordedGraphMeters":dict(feet), "basis":"exact way identity and geometry; repeated baseline observations can be included",
          "dem":load("phase10/dem_slope_assessment.json")})

    counts = Counter(f["properties"]["component_id"] for f in graph["features"])
    write("candidate_graph_comparison", {"points":len(by_node), "edges":len(old_ids),
          "edgeBearingComponentsBefore":len(counts), "edgeBearingComponentsAfter":len(counts),
          "addedNodes":0, "addedEdges":0, "operationalGraphChanged":False, "graph":"phase5_5/pedestrian_edges.geojson",
          "snapshotRepresentation":"existing graph plus empty verified cross-dataset connector list"})
    inventory = load("phase10/dataset_inventory.json")
    inventory["phase12Sources"] = {"municipalTopology":"phase10/candidate_accessibility_graph.json",
      "municipalDiagnostic":"phase10/pedestrian_network_matching.json", "osmObservations":input_path,
      "priority":"phase11_5/active_learning_priorities.json", "demMetadata":"phase10/dem_slope_assessment.json",
      "facilities":"phase10/api_integration_results.json", "elevators":"phase10/elevator_matching.json"}
    inventory["freshOsm"] = {"elements":dict(Counter(o["type"] for o in fresh["elements"])), "snapshotAt":collected,
      "crs":"WGS84", "bounds":[min(p["lon"] for p in fresh["elements"] if "lon" in p),
      min(p["lat"] for p in fresh["elements"] if "lat" in p), max(p["lon"] for p in fresh["elements"] if "lon" in p),
      max(p["lat"] for p in fresh["elements"] if "lat" in p)]}
    write("dataset_inventory", inventory)
    priorities = load("phase11_5/active_learning_priorities.json")["rows"]
    followups = []
    for position in ([126.93695,37.559963], [126.936972,37.557714]):
        edges = [str(f["id"]) for f in graph["features"] if any(math.dist(point, position)<.000006
                 for point in f["geometry"]["coordinates"])]
        followups.append({"position":position, "nearbyOsmEdgeIdsForReview":edges,
            "exactIdentityMatchedSlope":{edge:[item for item in matches.get(edge, []) if item["attribute"]=="slope"]
                for edge in edges if any(item["attribute"]=="slope" for item in matches.get(edge, []))},
            "physicalSlopeFieldVerified":False})
    write("active_learning_followup", {"phase11_5PriorityRows":len(priorities), "targeted":followups})
    print(json.dumps({"candidateRecords":len(candidates), "matchedEdges":len(matches),
          "evidenceRows":sum(map(len, matches.values())), "graphNodes":len(by_node), "graphEdges":len(old_ids),
          "crossingSegments":len(crosswalks), "edgeBearingComponents":len(counts)}))


if __name__ == "__main__":
    main()
