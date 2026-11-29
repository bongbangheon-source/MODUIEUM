"""Build the ModuIeum walk network from the three local OSM exports."""
import argparse
import csv
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "\uc6d0\ubcf8_OSM_\ub370\uc774\ud130.json"
ATTRIBUTION = "© OpenStreetMap contributors"
LICENSE = "https://opendatacommons.org/licenses/odbl/1-0/"
# West, south, east, north. Review envelope, not an official campus boundary.
PILOT_BBOX = (126.9315, 37.5598, 126.9450, 37.5745)
HIGHWAYS = {"steps", "footway", "path", "pedestrian", "service", "living_street", "residential"}
TAG_FIELDS = ("access", "foot", "wheelchair", "incline", "surface", "width", "oneway",
              "oneway:foot", "service", "kerb", "kerb:height", "step:height")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def load_references():
    geo = read_json(ROOT / "JSON_Data.geojson")
    ns = {"k": "http://www.opengis.net/kml/2.2"}
    kml = ET.parse(ROOT / "KML_data.kml")
    geo_refs = {}
    kml_refs = {}
    for feature in geo["features"]:
        geometry = feature["geometry"]
        points = geometry["coordinates"]
        if geometry["type"] == "Polygon":
            points, = points
        elif geometry["type"] != "LineString":
            raise ValueError("Unsupported GeoJSON geometry")
        key = feature["properties"]["@id"]
        if key in geo_refs:
            raise ValueError(f"Duplicate GeoJSON ID {key}")
        geo_refs[key] = points
    for placemark in kml.findall(".//k:Placemark", ns):
        key = placemark.find("k:ExtendedData/k:Data[@name='@id']/k:value", ns).text
        if key in kml_refs:
            raise ValueError(f"Duplicate KML ID {key}")
        coordinates, = placemark.findall(".//k:coordinates", ns)
        kml_refs[key] = [point.split(",")[:2] for point in coordinates.text.split()]
    return geo_refs, kml_refs


def geometry_segments(points):
    coords = [(round(float(x), 7), round(float(y), 7)) for x, y in points]
    return Counter(tuple(sorted((a, b))) for a, b in zip(coords, coords[1:]))


def distance_m(a, b):
    """Local ellipsoidal distance using WGS84 radii at the mean latitude."""
    semi_major = 6378137.0
    flattening = 1 / 298.257223563
    eccentricity_sq = flattening * (2 - flattening)
    latitude = math.radians((a[1] + b[1]) / 2)
    scale = math.sqrt(1 - eccentricity_sq * math.sin(latitude) ** 2)
    prime_vertical = semi_major / scale
    meridional = semi_major * (1 - eccentricity_sq) / scale ** 3
    delta_lon = (b[0] - a[0] + 180) % 360 - 180
    return math.hypot(meridional * math.radians(b[1] - a[1]),
                      prime_vertical * math.cos(latitude) * math.radians(delta_lon))


def in_pilot(point):
    west, south, east, north = PILOT_BBOX
    return west <= point[0] <= east and south <= point[1] <= north


def edge_zone(a, b):
    west, south, east, north = PILOT_BBOX
    if in_pilot(a) and in_pilot(b):
        return "pilot_review"
    # Clip the segment's parameter interval against the rectangle.
    lower, upper = 0.0, 1.0
    for start, end, low, high in ((a[0], b[0], west, east), (a[1], b[1], south, north)):
        if start == end:
            if not low <= start <= high:
                return "surrounding"
            continue
        entry, exit_ = sorted(((low - start) / (end - start), (high - start) / (end - start)))
        lower, upper = max(lower, entry), min(upper, exit_)
        if lower > upper:
            return "surrounding"
    return "boundary_review"


def pedestrian_access(tags):
    if "foot:conditional" in tags or "access:conditional" in tags:
        return "conditional_review"
    value = tags.get("foot", tags.get("access"))
    if value in {"yes", "designated", "permissive", "official"}:
        return value
    if value == "no":
        return "prohibited"
    if value in {"private", "customers", "destination", "delivery", "permit"}:
        return "restricted"
    if value is not None:
        return "conditional_review"
    return "service_review" if tags["highway"] == "service" else "untagged_review"


def incline_measurement(value):
    if re.fullmatch(r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|°)", value):
        return value
    return "unknown"


def build(elements, references, *, accepted_highways=HIGHWAYS, source=SOURCE):
    points = {}
    way_ids = set()
    nodes = set()
    edges = []
    excluded = defaultdict(list)
    skipped_segments = Counter()
    reference_diff = [[], []]

    for way in sorted(elements, key=lambda entry: entry["id"]):
        way_id = way["id"]
        key = f"way/{way_id}"
        if way["type"] != "way" or key in way_ids:
            raise ValueError(f"Unexpected or duplicate way {key}")
        way_ids.add(key)
        ids = way["nodes"]
        coords = [(point["lon"], point["lat"]) for point in way["geometry"]]
        if len(ids) != len(coords) or len(ids) < 2:
            raise ValueError(f"Invalid node/geometry alignment in {key}")
        for node, point in zip(ids, coords):
            if not (-180 <= point[0] <= 180 and -90 <= point[1] <= 90):
                raise ValueError(f"Invalid WGS84 coordinate on node {node}")
            if points.setdefault(node, point) != point:
                raise ValueError(f"Conflicting coordinates on node {node}")

        segments = geometry_segments(coords)
        for ref, differences in zip(references, reference_diff):
            if key in ref and geometry_segments(ref[key]) != segments:
                differences.append(way_id)

        tags = way.get("tags", {})
        highway = tags.get("highway")
        if tags.get("area") == "yes" or highway not in accepted_highways:
            reason = "area" if tags.get("area") == "yes" else "unsupported_highway"
            excluded[reason].append(way_id)
            continue

        nodes.update(ids)
        raw_tags = {tag: tags.get(tag, "unknown") for tag in TAG_FIELDS}
        access = pedestrian_access(tags)
        for index, (start, end) in enumerate(zip(ids, ids[1:])):
            a, b = points[start], points[end]
            if start == end:
                skipped_segments["self_loop"] += 1
                continue
            if a == b:
                skipped_segments["zero_distance_distinct_ids"] += 1
                continue
            edges.append({
                "edge_id": f"{way_id}:{index}", "from_node_id": start, "to_node_id": end,
                "osm_way_id": way_id, "segment_index": index, "highway": highway,
                "distance_m": round(distance_m(a, b), 6), "zone": edge_zone(a, b),
                "pedestrian_access": access, **raw_tags,
                "slope": incline_measurement(tags.get("incline", "")),
                "step_height": tags.get("step:height", "unknown"),
                "osm_tags": tags, "source": source,
            })

    if not edges:
        raise ValueError("No walk network edges")
    return points, nodes, edges, excluded, skipped_segments, way_ids, reference_diff


def analyze(nodes, edges, points):
    adjacency = {node: set() for node in nodes}
    pairs = Counter()
    way_pairs = Counter()
    neighbors_by_way = defaultdict(set)
    for edge in edges:
        a, b = edge["from_node_id"], edge["to_node_id"]
        adjacency[a].add(b)
        adjacency[b].add(a)
        pair = tuple(sorted((a, b)))
        pairs[pair] += 1
        way_pairs[edge["osm_way_id"], pair] += 1
        for node in (a, b):
            neighbors_by_way[node].add(edge["osm_way_id"])

    components = {}
    sizes = []
    for node in sorted(nodes):
        if node in components:
            continue
        component = len(sizes) + 1
        stack = [node]
        components[node] = component
        size = 0
        while stack:
            current = stack.pop()
            size += 1
            for neighbor in adjacency[current]:
                if neighbor not in components:
                    components[neighbor] = component
                    stack.append(neighbor)
        sizes.append(size)

    by_coordinate = defaultdict(set)
    for node in nodes:
        by_coordinate[points[node]].add(components[node])
    isolates = [node for node in sorted(nodes) if not adjacency[node]]
    dangling = sum(len(neighbors) == 1 for neighbors in adjacency.values())
    coincident = sum(len(groups) > 1 for groups in by_coordinate.values())
    shared = sum(len(ways) > 1 for ways in neighbors_by_way.values())
    return components, sizes, isolates, dangling, coincident, shared, pairs, way_pairs


def write_csv(path, rows):
    with path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def write_outputs(output):
    references = load_references()
    osm = read_json(ROOT / SOURCE)
    points, nodes, edges, excluded, skipped, way_ids, differences = build(osm["elements"], references)
    components, sizes, isolates, dangling, coincident, shared, pairs, way_pairs = analyze(nodes, edges, points)
    node_rows = []
    for node in sorted(nodes):
        lon, lat = points[node]
        node_rows.append({"osm_node_id": node, "longitude": lon, "latitude": lat,
                          "zone": "pilot_review" if in_pilot((lon, lat)) else "surrounding",
                          "component_id": components[node], "source": SOURCE})
    features = []
    for edge in edges:
        a, b = edge["from_node_id"], edge["to_node_id"]
        edge["component_id"] = components[a]
        features.append({"type": "Feature", "id": edge["edge_id"],
                         "geometry": {"type": "LineString", "coordinates": [points[a], points[b]]},
                         "properties": edge})
    report = validation_report(osm, references, points, nodes, edges, excluded, skipped, way_ids,
                               differences, sizes, isolates, dangling, coincident, shared, pairs, way_pairs)
    output.mkdir(parents=True, exist_ok=True)
    write_csv(output / "map_nodes.csv", node_rows)
    write_csv(output / "map_edges.csv", [
        {**edge, "osm_tags": json.dumps(edge["osm_tags"], ensure_ascii=False, sort_keys=True)}
        for edge in edges
    ])
    collection = {"type": "FeatureCollection", "attribution": ATTRIBUTION, "license": LICENSE,
                  "pilot_review_bbox": PILOT_BBOX, "features": features}
    with (output / "walk_network.geojson").open("w", encoding="utf-8", newline="\n") as file:
        json.dump(collection, file, ensure_ascii=False, separators=(",", ":"))
        file.write("\n")
    (output / "data_validation_report.md").write_text(report, encoding="utf-8")


def validation_report(osm, references, points, nodes, edges, excluded, skipped, way_ids,
                      differences, sizes, isolates, dangling, coincident, shared, pairs, way_pairs):
    way_count = len({edge["osm_way_id"] for edge in edges})
    step_edges = [edge for edge in edges if edge["highway"] == "steps"]
    steps = {edge["osm_way_id"] for edge in step_edges}
    source_steps = {way["id"] for way in osm["elements"] if way.get("tags", {}).get("highway") == "steps"}
    if steps != source_steps:
        raise ValueError(f"Step ways missing from graph: {sorted(source_steps - steps)}")
    lines = [
        "# ModuIeum walking network validation", "",
        "Regenerate from the workspace root with `python scripts/build_walk_network.py`.",
        "Use `--output PATH` to select a different output directory.", "",
        "## Input and reference comparison", "",
        f"- OSM snapshot {osm['osm3s']['timestamp_osm_base']}.",
    ]
    for name in (SOURCE, "JSON_Data.geojson", "KML_data.kml"):
        digest = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
        lines.append(f"- `{name}` SHA-256 `{digest}`")
    for name, ref, diff in zip(("GeoJSON", "KML"), references, differences):
        lines.append(f"- {name} has {len(ref)} ways, {len(way_ids - ref.keys())} missing IDs, "
                     f"{len(ref.keys() - way_ids)} extra IDs and {len(diff)} geometry mismatches "
                     "among shared IDs. Geometry comparison uses unordered segment multisets "
                     "with longitude and latitude rounded to seven decimal places.")
        if diff:
            lines.append(f"  Mismatched way IDs: {', '.join(map(str, diff))}.")
    lines.extend([
        "", "## Output and exclusions", "",
        f"- {len(nodes):,} graph nodes out of {len(points):,} source node IDs and {len(edges):,} edges "
        f"from {way_count:,} of {len(way_ids):,} ways.",
        f"- {len(points.keys() - nodes):,} source node IDs occur only on excluded ways.",
        f"- {len(way_ids) - way_count:,} ways have no exported edge.",
    ])
    for reason, ids in sorted(excluded.items()):
        lines.append(f"- Excluded {len(ids)} ways ({reason}). IDs: {', '.join(map(str, ids))}.")
    no_segment = way_ids - {f"way/{edge['osm_way_id']}" for edge in edges} - {
        f"way/{way}" for ids in excluded.values() for way in ids
    }
    if no_segment:
        lines.append(f"- Ways without a usable segment: {', '.join(sorted(no_segment))}.")
    lines.append(f"- Skipped segments: {dict(sorted(skipped.items())) or 'none'}.")
    lines.extend([
        f"- All {len(edges):,} edge endpoint pairs reference exported OSM node IDs. "
        "The edge ID is the OSM way ID and zero-based source segment index.",
        f"- All {len(source_steps):,} steps ways are represented by {len(step_edges):,} edges.",
        f"- Edge classes: {dict(sorted(Counter(e['highway'] for e in edges).items()))}.",
        f"- Service edges by pedestrian access review status: "
        f"{dict(sorted(Counter(e['pedestrian_access'] for e in edges if e['highway'] == 'service').items()))}.",
        f"- Missing data marked unknown on "
        f"{sum(e['wheelchair'] == 'unknown' for e in edges):,} wheelchair, "
        f"{sum(e['slope'] == 'unknown' for e in edges):,} measured slope and "
        f"{sum(e['step_height'] == 'unknown' for e in edges):,} step-height edges.",
        "", "## Topology", "",
        f"- {len(sizes):,} undirected components, largest {max(sizes):,} nodes. "
        f"Outside the largest component there are {len(sizes) - 1:,} components and "
        f"{len(nodes) - max(sizes):,} nodes. Size histogram (nodes: count) "
        f"{dict(sorted(Counter(sizes).items()))}.",
        f"- {len(isolates):,} isolated nodes. IDs: {isolates or 'none'}. "
        f"{dangling:,} degree-one nodes and {shared:,} nodes shared by multiple retained ways.",
        f"- {sum(count > 1 for count in pairs.values())} repeated undirected node pairs "
        f"with {sum(count - 1 for count in pairs.values())} extra edges. "
        f"{sum(count > 1 for count in way_pairs.values())} repeated pairs within the same way. "
        "Parallel records preserve way and segment provenance.",
        *[
            f"  - Repeated pair {pair}: " + ", ".join(edge["edge_id"] for edge in edges
                if tuple(sorted((edge["from_node_id"], edge["to_node_id"]))) == pair)
            for pair, count in sorted(pairs.items()) if count > 1
        ],
        f"- {coincident:,} exact-coordinate groups span separate components. These remain disconnected. "
        "Inspect smaller components and dangling ends using component_id in the CSV and GeoJSON.",
        "- Adjacency uses consecutive OSM node IDs. An intersection between shapes or nearby endpoints "
        "creates no junction. Connectivity includes all retained linework, including access-restricted edges.",
        "", "## Classification and review envelope", "",
        "- Pedestrian areas are excluded because the perimeter does not describe a traversable path. "
        "Use the original GeoJSON or KML as display context for those areas. "
        "The generated GeoJSON displays exported graph edges.",
        "- Explicit foot tags take precedence over general access tags. Conditional tags require review. "
        "Access-restricted ways remain visible in the topology. Untagged service ways require review. "
        "Exclude prohibited edges and resolve restricted/conditional edges before using the network for routing.",
        "- The edge order follows the original way. Tags are preserved, including oneway and oneway:foot. "
        "Directions have not been resolved into routing rules. Raw incline values can describe direction "
        "without a measured grade, and wheelchair values are copied directly from OSM.",
        "- Distances use a local WGS84 ellipsoid approximation based on meridional and prime vertical "
        "curvature at mean latitude, suitable for short local segments. They represent horizontal length.",
        f"- Proposed pilot review box (west, south, east, north) {PILOT_BBOX}. "
        "This is an approximate working envelope for the core campus and its approaches. "
        "Confirm a campus polygon and entrances with campus facilities data before using it as a boundary.",
        f"- Edge zoning: {dict(sorted(Counter(e['zone'] for e in edges).items()))}. "
        "The box contains both endpoints for pilot_review. A segment partially intersecting the box "
        "has boundary_review. Remaining edges are surrounding. The graph is not clipped.",
        "", "## License and attribution", "",
        f"- {ATTRIBUTION}. Source data and the derived graph and overlay are available under "
        f"[ODbL 1.0]({LICENSE}). Keep this notice and the license link with distributed data. "
        "Public distribution of an adapted database is subject to ODbL share-alike. "
        "For public use of a Produced Work from an adapted database, offer recipients "
        "a machine-readable copy of the adapted database or its alterations under ODbL section 4.6.",
        "- Display legible attribution near the public interactive map or routing result "
        "and link it to the [OSM copyright page](https://www.openstreetmap.org/copyright). "
        "See the [OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).",
    ])
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "phase1")
    write_outputs(parser.parse_args().output)


if __name__ == "__main__":
    main()
