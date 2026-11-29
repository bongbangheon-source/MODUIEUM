"""Summarize the preserved source files and match OSM IDs to the existing candidate graph."""
import csv
import hashlib
import json
import re
import zipfile
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1] / "data/phase1/sinchon-expansion"
DATA = ROOT / "wheelchair-data"
RAW = DATA / "raw"
BOX = (126.9167236, 37.5381475, 126.9599085, 37.5883603)
TAGS = ("kerb", "kerb:height", "incline", "width", "surface", "smoothness", "wheelchair",
        "tactile_paving", "ramp:wheelchair", "crossing", "crossing:signals", "entrance",
        "barrier", "layer", "level", "access", "foot")


def inside(lon, lat):
    try:
        lon, lat = float(lon), float(lat)
        return BOX[0] <= lon <= BOX[2] and BOX[1] <= lat <= BOX[3]
    except (ValueError, TypeError):
        return False


def filled(value):
    return value is not None and str(value).strip().lower() not in {"", "null", "unknown", "nan"}


def count_fields(rows, fields):
    return {field: sum(filled(row.get(field)) for row in rows) for field in fields}


def date_range(rows, field):
    dates = sorted({row[field].strip() for row in rows if filled(row.get(field))})
    return [dates[0], dates[-1]] if dates else []


def entrance_stats(include_rows=False):
    file = RAW / "OA-21699-wgs84.zip"
    if not file.exists():
        return None
    with zipfile.ZipFile(file) as archive:
        names = [name for name in archive.namelist() if name.lower().endswith(".dbf")]
        data = archive.read(names[0])
        cpg = archive.read(names[0][:-4] + ".cpg").decode().strip()
    # This export declares EUC-KR but includes the CP949 extension.
    encoding = "cp949" if cpg.upper() == "EUC-KR" else cpg
    header_len = int.from_bytes(data[8:10], "little")
    row_len = int.from_bytes(data[10:12], "little")
    header_count = int.from_bytes(data[4:8], "little")
    fields = [(data[i:i+11].split(b"\0", 1)[0].decode("ascii"), data[i+16])
              for i in range(32, header_len - 1, 32)]
    if sum(length for _, length in fields) + 1 != row_len or len(data) < header_len + row_len * header_count:
        raise ValueError("Incomplete entrance DBF")
    rows = []
    for i in range(header_count):
        offset = header_len + i * row_len
        if data[offset] == ord("*"):
            continue
        row = {}
        offset += 1
        for field, length in fields:
            row[field] = data[offset:offset+length].decode(encoding).strip()
            offset += length
        if inside(row["longitude"], row["latitude"]):
            rows.append(row)
    controls = ("ramp", "entrcdoorB", "entrcHeigh", "entrcGap", "wkOpertime",
                "satOpertim", "sumOpertim", "hlOpertime", "brllBlck")
    result = {"headerRows": header_count, "parallelCoordinateExports": len(names), "declaredEncoding": cpg, "encoding": encoding,
            "bboxRows": len(rows), "bboxFieldCoverage": count_fields(rows, controls),
            "bboxRampCodes": Counter(row["ramp"] for row in rows if filled(row["ramp"])),
            "bboxDateRange": date_range(rows, "refDate"), "fields": [field for field, _ in fields]}
    if include_rows:
        result["localRecords"] = rows
    return result


def crossing_stats():
    file = RAW / "OA-22906-crossings.csv"
    if not file.exists():
        return None
    with file.open(encoding="cp949", newline="") as handle:
        rows = list(csv.DictReader(handle))
    lon, lat = "경도", "위도"
    local = [row for row in rows if inside(row[lon], row[lat])]
    features = ("고원식횡단보도유무", "보행등유무", "음향신호기설치여부", "보행자작동신호기유무")
    return {"rows": len(rows), "bboxRows": len(local), "dateRange": date_range(local, "데이터기준일자"),
            "bboxDistricts": Counter(row["시군구명"] for row in local),
            "bboxUniqueDistrictCrossingIds": len({(row["시군구명"], row["횡단보도관리번호"]) for row in local}),
            "bboxValues": {field: Counter(row[field] for row in local) for field in features},
            "fields": list(rows[0])}


def read_sheet(file):
    body = file.read_text(encoding="utf-8")
    source = re.search(r'\blist\s*:\s*(\[[\s\S]*\])\s*}\s*$', body)[1]
    quoted = re.sub(r'"(?:\\.|[^"\\])*"|([A-Za-z_]\w*)\s*:|,\s*(?=\])',
                    lambda match: json.dumps(match[1]) + ":" if match[1] else
                    "" if match[0].startswith(",") else match[0], source)
    rows = json.loads(quoted)
    if len(rows) != int(re.search(r"\btotalCount\s*:\s*(\d+)", body)[1]):
        raise ValueError(f"Incomplete sheet: {file.name}")
    return rows


def wkt_envelope_hits(row):
    coords = re.findall(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)", row.get("NODE_WKT") or row.get("LNKG_WKT") or "")
    if not coords:
        return False
    lon, lat = zip(*((float(x), float(y)) for x, y in coords))
    return max(lon) >= BOX[0] and min(lon) <= BOX[2] and max(lat) >= BOX[1] and min(lat) <= BOX[3]


def sheet_stats(prefix):
    station_codes = {"sinchon": "149", "ewha": "134"}
    buckets = {}
    for file in sorted(RAW.glob(f"{prefix}-*.sheet.txt")):
        rows = read_sheet(file)
        slug = file.name.removeprefix(prefix + "-").removesuffix(".sheet.txt")
        exact = [row for row in rows if row.get("SBWY_STN_CD") == station_codes[slug]] if slug in station_codes else rows
        local = [row for row in exact if wkt_envelope_hits(row)]
        buckets[slug] = {
            "file": file.name, "rows": len(rows), "targetRows": len(exact),
            "targetTypes": Counter(row["NODE_TYPE"] for row in exact),
            "targetGeometryEnvelopeInBbox": len(local),
            "localTypes": Counter(row["NODE_TYPE"] for row in local),
            "flagOneMatches": {flag: sum(row.get(flag) == "1" for row in local) for flag in
                               (("LIFT", "ELVT") if slug in station_codes else ("CRSWK", "OVRP", "TNL", "BRG", "SBWY_NTW"))},
            "uniformWorkTimeRange": date_range(exact, "WORK_DTTM"),
            "fields": sorted(set().union(*(row.keys() for row in exact))),
        }
    return buckets


def osm_stats():
    file = RAW / "OSM-sinchon-accessibility.overpass.json"
    if not file.exists():
        return {"fresh": False, "reason": "Targeted Overpass file absent"}
    data = json.loads(file.read_text(encoding="utf-8"))
    if data.get("remark"):
        raise ValueError("Partial Overpass result")
    elements = data["elements"]
    by_id = {(e["type"], e["id"]): e.get("tags", {}) for e in elements}
    if len(by_id) != len(elements):
        raise ValueError("Duplicate OSM IDs in the targeted response")
    baseline = json.loads((ROOT / "sinchon_osm_expanded.json").read_text(encoding="utf-8"))
    old_ids = {(e["type"], e["id"]): e.get("tags", {}) for e in baseline["elements"]}
    graph = json.loads((ROOT / "phase5_5/pedestrian_edges.geojson").read_text(encoding="utf-8"))
    matched_ways, matched_nodes = {}, {}
    matched_edges = 0
    for feature in graph["features"]:
        edge = feature["properties"]
        way = ("way", edge.get("osm_way_id"))
        if way in by_id:
            matched_ways[way] = by_id[way]
            matched_edges += 1
        for field in ("from_node_id", "to_node_id"):
            node = ("node", edge.get(field))
            if node in by_id:
                matched_nodes[node] = by_id[node]
    return {
        "fresh": True, "base": data["osm3s"]["timestamp_osm_base"], "generator": data["generator"],
        "elements": len(elements), "featureTypes": Counter(e["type"] for e in elements),
        "fieldsByObjectType": {kind: count_fields([tags for (k, _), tags in by_id.items() if k == kind], TAGS)
                               for kind in ("node", "way", "relation")},
        "idsAbsentFromOldSnapshot": len(by_id.keys() - old_ids.keys()),
        "idsPresentInOldSnapshot": len(by_id.keys() & old_ids.keys()),
        "tagDifferencesForOldIds": sum(any(by_id[id_].get(field) != old_ids[id_].get(field) for field in TAGS)
                                      for id_ in by_id.keys() & old_ids.keys()),
        "candidateGraphEdges": len(graph["features"]), "matchedCandidateEdgesByWayId": matched_edges,
        "matchedCandidateWayIds": len(matched_ways), "matchedCandidateNodeIds": len(matched_nodes),
        "matchedWaysFieldCoverage": count_fields(matched_ways.values(), TAGS),
        "matchedNodesFieldCoverage": count_fields(matched_nodes.values(), TAGS),
    }


def main():
    result = {
        "bboxWestSouthEastNorth": BOX, "entrances": entrance_stats(), "crossings": crossing_stats(),
        "walking": sheet_stats("OA-21208"), "underground": sheet_stats("OA-21213"), "osm": osm_stats(),
        "rawFiles": [{"file": file.name, "bytes": file.stat().st_size,
                      "sha256": hashlib.sha256(file.read_bytes()).hexdigest()}
                     for file in sorted(RAW.iterdir()) if file.is_file()],
    }
    (DATA / "coverage-analysis.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
