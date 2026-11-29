"""Analyze user-supplied originals and emit diagnostic candidates without changing routing."""
import argparse
import csv
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from analyze_sinchon_wheelchair_data import BOX, RAW, ROOT, TAGS, entrance_stats, filled, inside, osm_stats

OUT = ROOT / "phase10"
FILES = {
    "walking": "서울시 자치구별 도보 네트워크 공간정보.csv",
    "crosswalk": "서울특별시 자치구 횡단보도 정보.csv",
    "elevator": "서울교통공사_교통약자_이용시설_승강기_가동현황.csv",
    "facility": "서울시 장애인편의시설 목록정보(한국사회보장정보원) .csv",
}
REGIONS = {"연세대 정문": (126.9368064, 37.5604517), "신촌역 3번": (126.9370061, 37.5555878),
           "이대역 1번": (126.9456142, 37.5568458), "서강대 정문": (126.937925314256, 37.5516352233547)}


def write(name, value):
    (OUT / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def source_csv(path, select):
    inventory = {"file": path.name, "bytes": path.stat().st_size, "sha256": hashlib.file_digest(path.open("rb"), "sha256").hexdigest(),
                 "encoding": "CP949", "rows": 0}
    missing, local = Counter(), []
    with path.open(encoding="cp949", newline="") as handle:
        for row in csv.DictReader(handle):
            inventory["rows"] += 1
            missing.update(key for key, value in row.items() if not filled(value))
            record = select(row)
            if record is not None:
                local.append(record)
        inventory["fields"] = list(row)
    inventory["missing"] = dict(missing)
    inventory["selectedRows"] = len(local)
    return inventory, local


def wkt(value):
    return [tuple(map(float, xy)) for xy in re.findall(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)", value)]


def envelope(points):
    lo, la = zip(*points)
    return min(lo) <= BOX[2] and max(lo) >= BOX[0] and min(la) <= BOX[3] and max(la) >= BOX[1]


def walking(row):
    kind = row["노드링크 유형"]
    points = wkt(row["노드 WKT"] if kind == "NODE" else row["링크 WKT"])
    if not points or not envelope(points):
        return None
    return {"kind": kind, "id": row["노드 ID"] if kind == "NODE" else row["링크 ID"],
            "from": row["시작노드 ID"], "to": row["종료노드 ID"], "geometry": points,
            "typeCode": row["노드 유형 코드"] if kind == "NODE" else row["링크 유형 코드"],
            "lengthMeters": row["링크 길이"], "district": row["시군구명"], "locality": row["읍면동명"],
            "portalCollectedAt": row["수집일자"], "observedYear": 2020,
            "flags": {field: row[field] for field in ("고가도로", "지하철네트워크", "교량", "터널", "육교", "횡단보도", "건물내")}}


def crosswalk(row):
    if not inside(row["경도"], row["위도"]):
        return None
    return {"id": row["시군구명"] + ":" + row["횡단보도관리번호"], "position": (float(row["경도"]), float(row["위도"])),
            "kind": row["횡단보도종류"], "raised": row["고원식횡단보도유무"], "signals": row["보행등유무"],
            "audio": row["음향신호기설치여부"], "button": row["보행자작동신호기유무"], "date": row["데이터기준일자"]}


def distance(a, b):
    return math.hypot((a[0] - b[0]) * 88_000, (a[1] - b[1]) * 111_000)


def grid_key(point):
    return math.floor(point[0] * 8800), math.floor(point[1] * 11100)


def index_points(points):
    index = defaultdict(list)
    for key, point in points:
        index[grid_key(point)].append((key, point))
    return index


def nearby(index, point, radius=10):
    x, y = grid_key(point)
    steps = math.ceil(radius / 10)
    matches = [(distance(point, obj), key) for dx in range(-steps, steps + 1)
               for dy in range(-steps, steps + 1) for key, obj in index.get((x+dx, y+dy), ())]
    return sorted((m, key) for m, key in matches if m <= radius)


def midpoint(points):
    return tuple((points[0][i] + points[-1][i]) / 2 for i in range(2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--downloads", type=Path, default=Path.home() / "Downloads")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    select = {"walking": walking, "crosswalk": crosswalk,
              "elevator": lambda r: r if r["역코드"] in {"0240", "0241"} and r["승강기 구분"].strip() == "EV" else None,
              "facility": lambda r: r if inside(r["시설경도"], r["시설위도"]) else None}
    inputs, selected = {}, {}
    for key, filename in FILES.items():
        inputs[key], selected[key] = source_csv(args.downloads / filename, select[key])
    inputs["walking"].update(source="https://data.seoul.go.kr/dataList/OA-21208/A/1/datasetView.do", crs="WGS84", observedYear=2020)
    inputs["crosswalk"].update(source="https://data.seoul.go.kr/dataList/OA-22906/S/1/datasetView.do", crs="longitude/latitude; datum unspecified")
    inputs["elevator"].update(source="https://data.seoul.go.kr/dataList/OA-15994/A/1/datasetView.do", crs=None, observedAt=None)
    inputs["facility"].update(source="https://data.seoul.go.kr/dataList/OA-23030/S/1/datasetView.do", crs="longitude/latitude; datum unspecified")
    entrances = entrance_stats(include_rows=True)
    local_entrances = entrances.pop("localRecords")
    inputs["entrance"] = {**entrances, "source": "https://data.seoul.go.kr/dataList/OA-21699/S/1/datasetView.do",
                          "file": "OA-21699-wgs84.zip", "bytes": (RAW / "OA-21699-wgs84.zip").stat().st_size, "crs": "WGS84"}
    inputs["dem"] = {"file":"37608.img","source":"https://www.data.go.kr/data/15059920/fileData.do",
                     "details":"dem_slope_assessment.json"}
    inputs["osm"] = {"file":"OSM-sinchon-accessibility.overpass.json","source":"https://www.openstreetmap.org/copyright",
                     "coordinates":"WGS84 longitude/latitude","details":"osm_accessibility_coverage.json"}
    inputs["underground"] = {"source":"https://data.seoul.go.kr/dataList/OA-21213/S/1/datasetView.do",
                            "coordinates":"WGS84","files":[file.name for file in sorted(RAW.glob("OA-21213-*.sheet.txt"))]}
    write("dataset_inventory", inputs)
    graph = json.loads((ROOT / "phase5_5/pedestrian_edges.geojson").read_text(encoding="utf-8"))
    osm_points = {}
    for feature in graph["features"]:
        props, points = feature["properties"], feature["geometry"]["coordinates"]
        osm_points[str(props["from_node_id"])] = points[0]
        osm_points[str(props["to_node_id"])] = points[-1]
    osm_index = index_points(osm_points.items())
    nodes = {obj["id"]:obj for obj in selected["walking"] if obj["kind"] == "NODE"}
    links = [obj for obj in selected["walking"] if obj["kind"] == "LINK"]
    crossings = [link for link in links if link["flags"]["횡단보도"] == "1"]
    crossing_index = index_points((link["id"],midpoint(link["geometry"])) for link in crossings)
    source_link_ids = {link["id"] for link in links}
    nearby_walk, used_links = [], []
    for link in links:
        a, b = link["geometry"][0], link["geometry"][-1]
        matches = [nearby(osm_index, x) for x in (a,b)]
        complete = link["from"] in nodes and link["to"] in nodes
        grade_separated = any(link["flags"][f] == "1" for f in ("고가도로","교량","터널","육교","지하철네트워크","건물내"))
        status = "spatial_review" if all(matches) else "no_osm_endpoint_within_10m"
        if not complete or grade_separated:
            status = "municipal_topology_or_level_review"
        candidate = {"municipalLinkId":link["id"], "status":status,"sourceEndpointsPresent":complete,
                     "gradeSeparatedFlag":grade_separated,"osmCandidates":[
                         {"distanceMeters":round(result[0][0],2),"nodeId":result[0][1]} if result else None for result in matches]}
        nearby_walk.append(candidate)
        used_links.append({**link, "evidence":{"source":"OA-21208","grade":"published_topology",
            "status":"unknown","wheelchair":None,"kerb":None,"slope":None,"width":None,"surface":None}})
    cross_matches = [{"sourceId":record["id"],"municipalCandidates":[
        {"id":key,"distanceMeters":round(m,2)} for m,key in nearby(crossing_index,record["position"],15)[:3]],
        "status":"unknown","boardingKerbs":None,"bothSidewalksVerified":False} for record in selected["crosswalk"]]
    entrance_matches = []
    for entry in local_entrances:
        point = (float(entry["longitude"]),float(entry["latitude"]))
        hits = nearby(osm_index,point,10)
        entrance_matches.append({"id":entry["id"],"name":entry["sisulNm"],"point":point,"observedOn":entry["refDate"],
                                 "rampCode":entry["ramp"],"widthBand":entry["entrcdoorB"],"gapCode":entry["entrcGap"],
                                 "osmNearbyNode":hits[0][1] if hits else None,"status":"unknown","connectorAdmitted":False})
    write("pedestrian_network_matching", {"records":nearby_walk,"nodeRows":len(nodes),"linkRows":len(links),
        "uniqueLinks":len(source_link_ids),"statusCounts":dict(Counter(x["status"] for x in nearby_walk)),
        "verifiedOsmConnectors":0,"crossingLinkRows":len(crossings),
        "bothSourceEndpointsPresent":sum(x["sourceEndpointsPresent"] for x in nearby_walk)})
    write("crosswalk_matching", {"records":cross_matches,"nearMunicipalCrossingMidpoint":sum(bool(r["municipalCandidates"]) for r in cross_matches),
                                 "verifiedBothSidewalks":0,"confirmedKerbMeasurements":0,
                                 "signals":dict(Counter(r["signals"] for r in selected["crosswalk"])),
                                 "raised":dict(Counter(r["raised"] for r in selected["crosswalk"]))})
    write("entrance_matching", {"records":entrance_matches,"nearOsmNode10m":sum(bool(r["osmNearbyNode"]) for r in entrance_matches),
                                  "verifiedConnectors":0})
    fresh = json.loads((RAW / "OSM-sinchon-accessibility.overpass.json").read_text(encoding="utf-8"))
    prior = json.loads((ROOT / "sinchon_osm_expanded.json").read_text(encoding="utf-8"))
    prior_tags = {(e["type"],e["id"]):e.get("tags",{}) for e in prior["elements"]}
    osm_overlays = []
    for item in fresh["elements"]:
        key = (item["type"],item["id"])
        facts = {field:value for field,value in item.get("tags",{}).items() if field in TAGS or field in ("highway","step_count")}
        if not facts:
            continue
        old = prior_tags.get(key,{})
        osm_overlays.append({"type":key[0],"id":key[1],"source":"OSM","observedAt":item.get("timestamp"),
            "exactPriorIdentity":key in prior_tags,
            "fields":{field:{"reported":value,"previous":old.get(field),
                             "status":"conflicting" if filled(old.get(field)) and old[field]!=value else "unknown"}
                      for field,value in facts.items()}})
    write("candidate_accessibility_graph", {"source":"OA-21208 + OSM diagnostic overlays","coordinateSystem":"WGS84","routingEnabled":False,
        "attachmentRule":"Municipal IDs define this graph. Spatial proximity requires review.",
        "nodes":list(nodes.values()),"links":used_links,"crosswalkRecords":selected["crosswalk"],
        "osmObservationOverlays":osm_overlays,"attachments":[]})
    def map_subset(rows, point_for, per_area):
        indexes = {id(row):row for point in REGIONS.values()
                   for row in sorted(rows,key=lambda x:distance(point_for(x),point))[:per_area]}
        return list(indexes.values())
    write("map_public_evidence", {
        "walkLinks":[{"id":r["id"],"geometry":r["geometry"]} for r in map_subset(links,lambda r:midpoint(r["geometry"]),36)],
        "crossings":map_subset(selected["crosswalk"],lambda r:r["position"],26)})
    osm = osm_stats()
    scope = [e for e in fresh["elements"] if e["type"] == "way"]
    osm["targetedWayCounts"] = {
        "steps":sum(e.get("tags",{}).get("highway")=="steps" for e in scope),
        "step_count":sum(filled(e.get("tags",{}).get("step_count")) for e in scope),
        "denominator":len(scope),
    }
    osm["targetedSampleNotNetworkCompleteness"] = True
    write("osm_accessibility_coverage", osm)
    write("elevator_matching", {"liveSnapshotDeviceRows":selected["elevator"],
        "installedReference":"../phase9-5/elevator_connection_results.json",
        "sharedPersistentIds":0,"verifiedConnectors":0})
    replay = json.loads((OUT / "replay/phase9_route_assessment_results.json").read_text(encoding="utf-8"))
    comparison = json.loads((ROOT / "phase9/phase9_benchmark_comparison.json").read_text(encoding="utf-8"))
    existing = {f["properties"]["edge_id"]:f["properties"] for f in graph["features"]}

    def fields_for(route):
        ids = route.get("edgeIds", [])
        edges = [existing[e_id] for e_id in ids if e_id in existing]
        flags = {field: sum(filled(e.get(field)) for e in edges)
                 for field in ("kerb","kerb:height","incline","width","surface","smoothness")}
        return {"source":route.get("source"),"edgeRecords":len(edges),"edgeCount":route.get("edgeCount"),
                "existingAttributeCounts":flags,
                "recordedSteps":sum(e["highway"]=="steps" for e in edges),
                "crossingEdgesWithBothSidewalksVerifiedByNewData":0,
                "status":route.get("assessment"),"newEvidenceApplied":0}

    write("route_assessment_results", {"method":"Phase 9 matching profiles replay; new candidate graph isolated",
        "ae":[{"id":row["id"],"profiles":[{"profile":p["profile"],
               "local":fields_for(p["phase9"]["local"] or {}),"external":p["phase9"]["external"]}
              for p in row["profiles"]]} for row in replay["ae"]],
        "service":[{"id":row["id"],"walk":fields_for(row["phase9"]["walk"] or {}),
                    "wheelchair":fields_for(row["phase9"]["wheelchair"] or {})} for row in replay["service"]],
        "verifiedConnectionsAdded":0,"confirmedAccessBlocksAdded":0,"fieldVerifiedRoutes":0})
    replay_comparison = json.loads((OUT / "replay/phase9_benchmark_comparison.json").read_text(encoding="utf-8"))
    write("phase9_6_comparison", {"method":"Same baseline and replayed profiles; no candidate attachments admitted",
        "phase9_6":{"ae":comparison["ae"]["phase9"],"service":comparison["service"]["phase9"]},
        "phase10":{"ae":replay_comparison["ae"]["phase9"],"service":replay_comparison["service"]["phase9"]},
        "confirmedPathDelta":0,"confirmedConnectionDelta":0,"measuredSlopeDelta":0})
    print(json.dumps({key: {"rows":inputs[key]["rows"],"local":len(rows)}
                      for key,rows in selected.items()}, ensure_ascii=True))


if __name__ == "__main__":
    main()
