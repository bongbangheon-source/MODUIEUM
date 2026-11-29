"""Build an offline, explicitly connected pedestrian candidate and GIS review layers."""
import csv
import json
from collections import Counter, defaultdict
from itertools import combinations
from math import floor
from pathlib import Path

from scripts.build_sinchon_phase5 import OUTPUT as PHASE5, retained, tag_blocked
from scripts.build_walk_network import analyze, distance_m
from scripts.validate_sinchon_phase3 import FOLDER, read, read_csv, validate_graph

OUTPUT = FOLDER / "phase5_5"
ATTRIBUTION = "© OpenStreetMap contributors, ODbL: https://www.openstreetmap.org/copyright"
VERIFIED = "verified_connection"
CANDIDATE = "candidate_connection"
REJECTED = "rejected_connection"


def classify_node(tags):
    if tags.get("entrance") not in (None, "no") or tags.get("railway") == "subway_entrance":
        return "entrance"
    if tags.get("kerb") or tags.get("kerb:height") or tags.get("barrier") == "kerb":
        return "kerb"
    if tags.get("barrier") not in (None, "no"):
        return "barrier"
    if tags.get("highway") == "crossing":
        return "crossing"
    if tags.get("highway") == "elevator":
        return "elevator"
    return "junction"


def edge_type(tags, endpoints=()):
    highway, footway = tags.get("highway"), tags.get("footway")
    if highway == "steps":
        return "steps"
    if (highway == "footway" and footway == "crossing") or highway == "crossing":
        return "crossing"
    if highway == "footway" and footway == "sidewalk":
        return "sidewalk"
    if highway == "corridor" or tags.get("indoor") in {"yes", "corridor"}:
        return "indoor"
    if highway == "footway" and footway == "link":
        if "kerb" in endpoints:
            return "curb_connector"
        if "entrance" in endpoints:
            return "entrance_connector"
    if highway == "pedestrian":
        return "pedestrian"
    if highway in {"footway", "path", "track"}:
        return "footway"
    if highway in {"service", "living_street", "residential", "unclassified", "tertiary",
                   "secondary", "primary", "trunk", "road"} or (highway or "").endswith("_link"):
        return "shared_street"
    return "unknown"


def keep_edge(props):
    return props.get("walking_admission") == "permitted" and retained(props)


def intersection(a, b, c, d):
    """Return the proper intersection of two open segments, if any."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    ex, ey = d[0] - c[0], d[1] - c[1]
    qx, qy = c[0] - a[0], c[1] - a[1]
    determinant = dx * ey - dy * ex
    if determinant:
        t, u = (qx * ey - qy * ex) / determinant, (qx * dy - qy * dx) / determinant
        if 0 < t < 1 and 0 < u < 1:
            return a[0] + t * dx, a[1] + t * dy
    return None


def distinct_height(a, b):
    for key in ("layer", "level"):
        first, second = a.get(key), b.get(key)
        if first and second and set(first.split(";")).isdisjoint(second.split(";")):
            return True
    def grade(tags):
        if tags.get("bridge") not in (None, "no"):
            return 1
        if tags.get("tunnel") not in (None, "no") and tags.get("tunnel") != "building_passage":
            return -1
        return 0
    return grade(a) != grade(b)


def point_geometry(position):
    return {"type": "Point", "coordinates": position}


def feature(key, geometry, props):
    return {"type": "Feature", "id": key, "geometry": geometry, "properties": props}


def write(name, value):
    with (OUTPUT / name).open("w", encoding="utf-8", newline="\n") as file:
        json.dump(value, file, ensure_ascii=False, separators=(",", ":"))
        file.write("\n")


def collection(name, features, **metadata):
    write(name + ".geojson", {"type": "FeatureCollection", "attribution": ATTRIBUTION,
                             **metadata, "features": features})


def cells(a, b, size):
    x0, x1 = sorted(floor(p[0] * 88200 / size) for p in (a, b))
    y0, y1 = sorted(floor(p[1] * 111132 / size) for p in (a, b))
    return ((x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))


def diagnose(points, incident, candidates, raw_nodes, raw_ways, thresholds, landmarks):
    evidence = []

    def record(kind, status, key, why, geometry, *, node=None, target=None, way=None, distance=None, source=None):
        evidence.append(feature(f"{kind}:{key}", geometry, {
            "type": kind, "status": status, "reason": why, "node_id": node,
            "target_id": target, "way_id": way, "distance_m": distance,
            "source": source or ATTRIBUTION,
        }))

    bins = defaultdict(list)
    for node, edges in sorted(incident.items()):
        neighbors = {p for edge in edges for p in endpoints(edge)} - {node}
        if len(neighbors) == 1:
            bins[next(cells(points[node], points[node], max(thresholds)))].append(node)
    limit = max(thresholds)
    for (gx, gy), items in bins.items():
        for node in items:
            for x in range(gx - 1, gx + 2):
                for y in range(gy - 1, gy + 2):
                    for target in bins.get((x, y), ()):
                        if target <= node or any(target in endpoints(e) for e in incident[node]):
                            continue
                        meters = distance_m(points[node], points[target])
                        if meters <= limit:
                            record("A", CANDIDATE, f"{node}:{target}", "nearby_dangling_distinct_osm_ids",
                                   {"type": "LineString", "coordinates": [points[node], points[target]]},
                                   node=node, target=target, distance=round(meters, 6))

    crossing_ends = defaultdict(Counter)
    for edge in candidates:
        p = edge["properties"]
        if p["edgeType"] == "crossing":
            crossing_ends[p["osm_way_id"]].update(endpoints(edge))
    for way, counts in crossing_ends.items():
        for node, count in counts.items():
            if count != 1:
                continue
            adjacent = {e["properties"]["edgeType"] for e in incident[node]
                        if e["properties"]["osm_way_id"] != way}
            aligned = adjacent.intersection({"sidewalk", "footway", "curb_connector", "pedestrian",
                                             "entrance_connector", "steps", "indoor"})
            status = VERIFIED if aligned else CANDIDATE
            reasons = sorted(adjacent)
            if classify_node(raw_nodes.get(node, {}).get("tags", {})) == "kerb":
                reasons.append("kerb")
            reason = ("explicit_shared_osm_node" if aligned else "no_confirmed_pedestrian_alignment") + ":" + ",".join(reasons)
            record("B", status, f"{way}:{node}", reason, point_geometry(points[node]), node=node, way=way)
    for node, raw in sorted(raw_nodes.items()):
        tags = raw.get("tags", {})
        if classify_node(tags) == "entrance":
            status = REJECTED if node_blocked(tags) else VERIFIED if node in incident else CANDIDATE
            reason = {REJECTED: "explicit_node_access_restriction", VERIFIED: "existing_incident_osm_edge",
                      CANDIDATE: "no_incident_admitted_osm_edge"}[status]
            record("C", status, node, reason, point_geometry((raw["lon"], raw["lat"])), node=node)
        if node_blocked(tags) or classify_node(tags) == "barrier":
            status = REJECTED if node_blocked(tags) else CANDIDATE
            record("F", status, f"node:{node}", "node_restriction" if status == REJECTED else "barrier_passage_review",
                   point_geometry((raw["lon"], raw["lat"])), node=node)

    gate = landmarks["sogang"]
    record("C", CANDIDATE, "sogang-main-gate", "location_only_no_walk_connection",
           None, source=gate["source"])

    for row in read_csv(PHASE5 / "excluded_way_review.csv"):
        way = int(row["osm_way_id"])
        raw = raw_ways[way]
        geometry = raw.get("geometry", [])
        if not geometry:
            continue
        coordinates = [(p["lon"], p["lat"]) for p in geometry]
        review_geometry = ({"type": "LineString", "coordinates": coordinates}
                           if len(coordinates) > 1 else point_geometry(coordinates[0]))
        reason = row["classification"] + ":" + row["reason"]
        blocked = row["classification"] == "prohibited"
        record("F" if blocked else "D", REJECTED if blocked else CANDIDATE, way, reason,
               review_geometry, way=way, source=f'OSM way {way} v{row["version"]} ({row["timestamp"]})')

    segments_by_cell = defaultdict(list)
    checked = set()
    for i, edge in enumerate(candidates):
        a, b = edge["geometry"]["coordinates"]
        for cell in cells(a, b, 30):
            for j in segments_by_cell[cell]:
                other = candidates[j]
                if set(endpoints(edge)) & set(endpoints(other)):
                    continue
                p, q = edge["properties"], other["properties"]
                if not distinct_height(p["osm_tags"], q["osm_tags"]) or (j, i) in checked:
                    continue
                checked.add((j, i))
                location = intersection(a, b, *other["geometry"]["coordinates"])
                if location:
                    record("E", REJECTED, f"{j}:{i}", "grade_separation_tags_without_shared_node",
                           point_geometry(location), way=p["osm_way_id"],
                           source=f'OSM ways {p["osm_way_id"]}, {q["osm_way_id"]}')
            segments_by_cell[cell].append(i)
    return evidence


def endpoints(edge):
    p = edge["properties"]
    return p["from_node_id"], p["to_node_id"]


def node_blocked(tags):
    return tag_blocked(tags) or tags.get("locked") == "yes"


def main():
    settings = read(Path(__file__).with_name("sinchon_phase55.json"))
    thresholds = settings["candidate_distances_m"]
    if not thresholds or any(value <= 0 for value in thresholds) or sorted(set(thresholds)) != thresholds:
        raise ValueError("Expected strictly increasing positive diagnostic distances")
    snapshot = read(FOLDER / "sinchon_osm_expanded.json")
    raw_nodes, raw_ways = {}, {}
    for item in snapshot["elements"]:
        if item["type"] == "node":
            raw_nodes[item["id"]] = item
        elif item["type"] == "way":
            raw_ways[item["id"]] = item
    for name in ("ewha-exit", "sogang-approach"):
        for item in read(PHASE5 / (name + ".osm.json"))["elements"]:
            if item["type"] == "node" and item["version"] >= raw_nodes.get(item["id"], {}).get("version", 0):
                raw_nodes[item["id"]] = {**item, "local_source": "phase5/" + name + ".osm.json"}
    for name in ("ewha-exit-ways", "sogang-approach-ways"):
        for item in read(PHASE5 / (name + ".osm.json"))["elements"]:
            if item["type"] == "way" and item["id"] not in raw_ways:
                raw_ways[item["id"]] = item
    tags_by_node = {node: raw.get("tags", {}) for node, raw in raw_nodes.items()}
    baseline = read(PHASE5 / "walk_network.geojson")
    baseline_routes = read(PHASE5 / "phase5_route_validation.json")
    candidates, review = [], []
    points, incident = {}, defaultdict(list)
    removed = Counter()
    for f in baseline["features"]:
        p = f["properties"]
        a, b = endpoints(f)
        types = [classify_node(tags_by_node.get(n, {})) for n in (a, b)]
        access = p["walking_admission"]
        if any(node_blocked(tags_by_node.get(n, {})) for n in (a, b)):
            access = "prohibited"
        p.update(edgeType=edge_type(p["osm_tags"], types), pedestrianAccess=access,
                 wheelchairAccessibility=p["wheelchair"], smoothness=p["osm_tags"].get("smoothness"),
                 crossingType=p["osm_tags"].get("crossing"), connectivity="shared_osm_node_ids")
        if not keep_edge(p) or access != "permitted":
            removed[access] += 1
            review.append(f)
            continue
        for node, position in zip((a, b), f["geometry"]["coordinates"], strict=True):
            position = tuple(position)
            if points.setdefault(node, position) != position:
                raise ValueError(f"Inconsistent geometry for OSM node {node}")
            incident[node].append(f)
        raw = raw_ways[p["osm_way_id"]]
        i = p["segment_index"]
        if tuple(raw["nodes"][i:i + 2]) != (a, b):
            raise ValueError(f'Edge {p["edge_id"]} lacks matching consecutive OSM nodes')
        candidates.append(f)
    edges = [f["properties"] for f in candidates]
    components, *_ = analyze(points, edges, points)
    nodes, node_rows = [], []
    for node, position in sorted(points.items()):
        raw = raw_nodes.get(node, {})
        tags = tags_by_node.get(node, {})
        if raw and (raw["lon"], raw["lat"]) != position:
            raise ValueError(f"Tagged node geometry disagrees for OSM node {node}")
        props = {"nodeId": str(node), "osmId": node, "latitude": position[1], "longitude": position[0],
                 "nodeType": classify_node(tags), "kerbType": tags.get("kerb", "unknown"),
                 "barrierType": tags.get("barrier"), "level": tags.get("level"), "tags": tags,
                 "kerbHeight": tags.get("kerb:height"), "component_id": components[node],
                 "source": raw.get("local_source", "sinchon_osm_expanded.json"),
                 "verificationStatus": "unverified", "osmVersion": raw.get("version")}
        nodes.append(feature(str(node), point_geometry(position), props))
        node_rows.append({**props, "osm_node_id": node})
    for e in edges:
        e["component_id"] = components[e["from_node_id"]]
    stats = validate_graph(node_rows, edges)
    diagnostics = diagnose(points, incident, candidates, raw_nodes, raw_ways, thresholds, baseline_routes["landmarks"])
    for f in review:
        p = f["properties"]
        state = REJECTED if p["pedestrianAccess"] == "prohibited" else CANDIDATE
        diagnostics.append(feature("F:edge:" + f["id"] if state == REJECTED else "D:edge:" + f["id"], f["geometry"], {
            "type": "F" if state == REJECTED else "D", "status": state,
            "reason": "node_access_restriction" if state == REJECTED else p["walking_basis"],
            "node_id": p["from_node_id"], "target_id": p["to_node_id"], "way_id": p["osm_way_id"],
            "distance_m": None, "source": p["source"],
        }))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    metadata = {"snapshot_at": baseline["snapshot_at"]}
    collection("pedestrian_nodes", nodes, **metadata)
    collection("pedestrian_edges", candidates, **metadata)
    collection("sidewalk_network", [f for f in candidates if f["properties"]["edgeType"] in {
        "sidewalk", "curb_connector", "crossing", "entrance_connector", "footway"}], **metadata)
    collection("crossing_connections", [f for f in diagnostics if f["properties"]["type"] == "B"], **metadata)
    collection("connection_candidates", diagnostics, **metadata)
    collection("walking_access_review", review, **metadata)
    with (OUTPUT / "connection_evidence.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=["id", *diagnostics[0]["properties"]])
        writer.writeheader()
        writer.writerows({"id": f["id"], **f["properties"]} for f in diagnostics)
    summary = {
        "baseline": read(PHASE5 / "phase5_graph_validation.json")["candidate"], "candidate": stats,
        "removed_edges_by_walking_admission": dict(removed), "new_edges": 0,
        "edge_types": dict(Counter(e["edgeType"] for e in edges)),
        "node_types": dict(Counter(f["properties"]["nodeType"] for f in nodes)),
        "diagnostics": {kind: dict(Counter(f["properties"]["status"] for f in diagnostics
                                           if f["properties"]["type"] == kind)) for kind in "ABCDEF"},
        "dangling_pair_counts_by_threshold_m": {limit: sum(f["properties"]["type"] == "A" and
            f["properties"]["distance_m"] <= limit for f in diagnostics) for limit in thresholds},
        **metadata,
    }
    landmarks = {}
    for key, mark in baseline_routes["landmarks"].items():
        node = int(mark["node"]) if mark.get("node") else None
        center = mark["position"]
        nearby = {n for n, p in points.items() if distance_m(center, p) <= settings["landmark_review_radius_m"]}
        local = [f for f in candidates if nearby.intersection(endpoints(f))]
        raw = raw_nodes.get(int(mark["id"]), {}) if mark.get("id") else {}
        nearest = mark.get("nearest")
        prior_id = nearest.get("id") if isinstance(nearest, dict) else nearest
        prior_node = int(prior_id) if prior_id else None
        radius = settings["landmark_review_radius_m"]
        review_ways = []
        for f in diagnostics:
            p = f["properties"]
            geometry = f["geometry"]
            if p["type"] not in {"D", "F"} or not p["way_id"] or not geometry:
                continue
            coordinates = geometry["coordinates"]
            positions = coordinates if geometry["type"] == "LineString" else [coordinates]
            if any(distance_m(center, pos) <= radius for pos in positions):
                review_ways.append(p["way_id"])
        landmarks[key] = {"node": str(node) if node in points else None, "component": components.get(node),
            "tagged_osm_node": raw.get("id"), "tags": raw.get("tags", {}),
            "raw_incident_ways": [w["id"] for w in raw_ways.values() if node in w.get("nodes", [])]
                if node else [w["id"] for w in raw_ways.values() if raw and raw["id"] in w.get("nodes", [])],
            "nearby_components": dict(Counter(components[n] for n in sorted(nearby))),
            "nearby_edge_types": dict(Counter(e["properties"]["edgeType"] for e in local)),
            "nearby_kerb_nodes": sorted(n for n in nearby if classify_node(tags_by_node.get(n, {})) == "kerb"),
            "incident_edges": [f["id"] for f in incident.get(node, [])],
            "nearby_review_way_ids": sorted(set(review_ways)),
            "prior_nearest_candidate_component": components.get(prior_node),
            "osm_node_version": raw.get("version"), "osm_node_timestamp": raw.get("timestamp"),
            "nearby_osm_gate_or_entrance_ids": sorted(n for n, obj in raw_nodes.items()
                if (classify_node(obj.get("tags", {})) == "entrance" or obj.get("tags", {}).get("barrier") == "gate")
                and distance_m(center, (obj["lon"], obj["lat"])) <= settings["landmark_review_radius_m"]),
            "reference": mark}
    summary["landmark_review_radius_m"] = settings["landmark_review_radius_m"]
    summary["landmarks"] = landmarks
    write("network_validation.json", summary)
    print(json.dumps({k:v for k,v in summary.items() if k != "landmarks"}))


if __name__ == "__main__":
    main()
