"""Validate targeted public OSM evidence and materialize the offline phase 3 candidate."""
import csv
import hashlib
import json
import shutil
from collections import Counter, defaultdict
from pathlib import Path

from scripts.build_sinchon_expansion import eligible, FOLDER

PHASE3 = FOLDER / "phase3"
BASELINE = FOLDER / "processed"
EXIT = 3404904818
APPROACH = 9958202193
SOURCES = {
    "ewha-local": "map.json?bbox=126.9442,37.5558,126.9473,37.5582",
    "sogang-local": "map.json?bbox=126.9367,37.5509,126.9383,37.5521",
    "ewha-exit-ways": "node/3404904818/ways.json",
    "sogang-approach-ways": "node/9958202193/ways.json",
}
BASE_URL = "https://api.openstreetmap.org/api/0.6/"
COPY = ("map_nodes.csv","map_edges.csv","walk_network.geojson")

def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def index(payload, *, allow_empty=False):
    if payload.get("remark") or not isinstance(payload.get("elements"),list):
        raise ValueError("Invalid or partial OSM response")
    records = {}
    for item in payload["elements"]:
        key = item["type"],item["id"]
        if key in records or key[0] not in {"node","way","relation"} or not isinstance(key[1],int) or key[1]<=0:
            raise ValueError(f"Duplicate or invalid OSM object {key}")
        if not isinstance(item.get("version"),int) or item["version"]<1 or not item.get("timestamp"):
            raise ValueError(f"Missing version metadata for {key}")
        records[key] = item
    if not records and not allow_empty:
        raise ValueError("Empty OSM response")
    return records

def fields(a,b,kind):
    detail = ("lat","lon") if kind=="node" else ("nodes",) if kind=="way" else ("members",)
    def value(item,key):
        if key=="members":
            return [(m["type"],int(str(m["ref"]).removeprefix("_fullGeom")),m["role"])
                    for m in item.get(key,[])]
        return item.get(key,{}) if key=="tags" else item.get(key)
    return [key for key in ("version","timestamp","tags",*detail) if value(a,key)!=value(b,key)]

def read_csv(path):
    with path.open(encoding="utf-8-sig",newline="") as file:
        return list(csv.DictReader(file))

def validate_graph(nodes,edges):
    from scripts.build_walk_network import analyze
    points={int(n["osm_node_id"]):(float(n["longitude"]),float(n["latitude"])) for n in nodes}
    if len(points)!=len(nodes):
        raise ValueError("Duplicate graph nodes")
    pairs={e["edge_id"] for e in edges}
    if len(pairs)!=len(edges):
        raise ValueError("Duplicate graph edge IDs")
    formatted=[]
    for e in edges:
        a,b=int(e["from_node_id"]),int(e["to_node_id"])
        if a not in points or b not in points:
            raise ValueError(f"Missing endpoint for {e['edge_id']}")
        formatted.append({"from_node_id":a,"to_node_id":b,"osm_way_id":int(e["osm_way_id"])})
    components,sizes,isolated,_,coincident,_,duplicates,_=analyze(set(points),formatted,points)
    if any(components[int(n["osm_node_id"])]!=int(n["component_id"]) for n in nodes):
        raise ValueError("Stored component ID mismatch")
    return {"nodes":len(nodes),"edges":len(edges),"components":len(sizes),"largest":max(sizes),
      "isolates":len(isolated),"coincident_distinct_components":coincident,
      "parallel_node_pairs":sum(v>1 for v in duplicates.values()),"steps":sum(e["highway"]=="steps" for e in edges),
      "wheelchair":dict(Counter(e["wheelchair"] for e in edges)),
      "unknown_slope":sum(e["slope"]=="unknown" for e in edges),
      "unknown_step_height":sum(e["step_height"]=="unknown" for e in edges)}

def main():
    prior=index(read(FOLDER/"sinchon_osm_expanded.json"))
    prior_coordinates={node:(pos["lon"],pos["lat"]) for (kind,_),way in prior.items() if kind=="way"
                       for node,pos in zip(way["nodes"],way["geometry"])}
    found={}
    provenance=defaultdict(list)
    inputs={}
    for name,endpoint in SOURCES.items():
        path=PHASE3/(name+".osm.json")
        part=index(read(path),allow_empty=name=="ewha-exit-ways")
        available={key[1] for key in part if key[0]=="node"}
        if name.endswith("-local"):
            for key,item in part.items():
                if key[0]=="way" and not set(item["nodes"])<=available:
                    raise ValueError(f"Missing OSM way node in {name} {key[1]}")
        for key,item in part.items():
            if key in found and fields(found[key],item,key[0]):
                raise ValueError(f"Conflicting supplemental object {key}")
            found[key]=item
            provenance[key].append(name)
        inputs[name]={"url":BASE_URL+endpoint,"objects":len(part),"sha256":hashlib.sha256(path.read_bytes()).hexdigest()}
    for (kind,osm_id),item in found.items():
        if kind=="node" and osm_id in prior_coordinates:
            if prior_coordinates[osm_id]!=(item["lon"],item["lat"]):
                raise ValueError(f"Conflicting coordinate on shared way node {osm_id}")
    if inputs["ewha-exit-ways"]["objects"] or any(key[0]=="way" and EXIT in item["nodes"] for key,item in found.items()):
        raise ValueError("Exit ways were found. Review and rebuild using verified topology.")
    if not any(key[0]=="way" and APPROACH in item["nodes"] for key,item in found.items()):
        raise ValueError("Expected Sogang approach evidence")
    rows=[]
    additions=[]
    changed=[]
    for key,item in sorted(found.items()):
        old=prior.get(key)
        delta=fields(old,item,key[0]) if old else []
        if old and delta:
            changed.append(key)
        if not old and key[0]=="way" and eligible(item,set()):
            additions.append(key)
        if not old or delta:
            tags=item.get("tags",{})
            rows.append({"type":key[0],"id":key[1],"state":"changed" if old else "additional_context",
                "old_version":old and old["version"],"new_version":item["version"],"osm_timestamp":item["timestamp"],
                "changed_fields":"|".join(delta),"highway":tags.get("highway"),"foot":tags.get("foot"),
                "sources":"|".join(provenance[key]),"admitted_to_graph":False})
    if changed or additions:
        raise ValueError(f"Manual review required: {len(changed)} changed objects, {len(additions)} eligible ways")
    nodes,edges=(read_csv(BASELINE/name) for name in COPY[:2])
    stats=validate_graph(nodes,edges)
    for name in COPY:
        shutil.copyfile(BASELINE/name,PHASE3/name)
    with (PHASE3/"osm_changes.csv").open("w",encoding="utf-8-sig",newline="") as file:
        writer=csv.DictWriter(file,fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    (PHASE3/"phase3_graph_validation.json").write_text(json.dumps({
        "candidate":"phase3","baseline":"phase2","inputs":inputs,"unique_supplemental_objects":len(found),
        "unchanged_shared_objects":len(found)-len(rows),"additional_context_objects":len(rows),
        "changed_objects":len(changed),"new_admitted_ways":len(additions),"new_edges":0,
        "additional_highway_ways":[row for row in rows if row["type"]=="way" and row["highway"]],
        "graph":stats,"output_sha256":{name:hashlib.sha256((PHASE3/name).read_bytes()).hexdigest() for name in COPY},
    },ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(stats)

if __name__=="__main__":
    main()
