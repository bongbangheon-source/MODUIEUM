"""Build a separate evidence-reviewed routing candidate from the phase 3 graph."""
import hashlib
import json
from collections import Counter
from pathlib import Path

from scripts.build_sinchon_expansion import VERIFIED_FOOT
from scripts.build_walk_network import analyze, write_csv
from scripts.validate_sinchon_phase3 import PHASE3, FOLDER, fields, index, read, read_csv, validate_graph

OUTPUT = FOLDER / "phase5"
BLOCKED = {"prohibited","restricted","conditional_review"}
TAG_BLOCKED = {"no","private","customers","destination","delivery","permit","use_sidepath"}

def tag_blocked(tags):
    return tags.get("foot",tags.get("access")) in TAG_BLOCKED or bool(
        tags.get("foot:conditional") or tags.get("access:conditional"))

def retained(edge):
    return (edge["pedestrian_access"] not in BLOCKED and edge.get("verification_status")!="rejected"
            and not tag_blocked(edge.get("osm_tags",{})))

def admission(tags, count):
    if tag_blocked(tags):
        return "prohibited","explicit_or_unresolved_access_restriction"
    if tags.get("area")=="yes":
        return "unconfirmed","area_perimeter_is_not_a_walkable_line"
    if tags.get("foot",tags.get("access")) in VERIFIED_FOOT:
        return "permitted","explicit_access_tag"
    if count and tags.get("highway") in {"footway","pedestrian","path","steps","living_street"}:
        return "permitted","existing_designated_or_shared_walk_alignment"
    if tags.get("sidewalk") not in (None,"no","none"):
        return "unconfirmed","sidewalk_tag_does_not_certify_road_centerline"
    if tags.get("highway")=="corridor":
        return "unconfirmed","indoor_scope_access_or_level_not_proven"
    return "unconfirmed","no_explicit_walking_permission"

def write_json(name,value):
    (OUTPUT/name).write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

def evidence():
    prior_sources=[index(read(PHASE3/f"{name}-local.osm.json")) for name in ("ewha","sogang")]
    original=index(read(FOLDER/"sinchon_osm_expanded.json"))
    collected={}
    changed=[]
    source=read(OUTPUT/"osm_sources.json")
    for name in ("ewha-exit","ewha-exit-ways","sogang-approach","sogang-approach-ways"):
        path=OUTPUT/f"{name}.osm.json"
        objects=index(read(path),allow_empty=name=="ewha-exit-ways")
        meta=source[name]
        if len(objects)!=meta.get("objects"):
            raise ValueError(f"Inconsistent download manifest: {name}")
        meta["sha256"]=hashlib.sha256(path.read_bytes()).hexdigest()
        for key,item in objects.items():
            if key in collected and fields(collected[key],item,key[0]):
                raise ValueError(f"Conflicting current OSM response {key}")
            collected[key]=item
            old=next((part[key] for part in prior_sources if key in part),original.get(key))
            if old is None or fields(old,item,key[0]):
                changed.append(key)
    if changed or source["ewha-exit-ways"]["objects"] or not source["sogang-approach-ways"]["objects"]:
        raise ValueError("Source connectivity changed; inspect before building")
    return source,len(collected)

def main():
    sources,count=evidence()
    baseline=read(PHASE3/"walk_network.geojson")
    raw_nodes=read_csv(PHASE3/"map_nodes.csv")
    existing=[f["properties"] for f in baseline["features"]]
    baseline_stats=validate_graph(raw_nodes,existing)
    candidates=[feature for feature in baseline["features"] if retained(feature["properties"])]
    edges=[f["properties"] for f in candidates]
    ids={int(e[field]) for e in edges for field in ("from_node_id","to_node_id")}
    points={int(node["osm_node_id"]):(float(node["longitude"]),float(node["latitude"])) for node in raw_nodes}
    components,*_=analyze(ids,edges,points)
    nodes=[{**node,"component_id":components[int(node["osm_node_id"])]} for node in raw_nodes
           if int(node["osm_node_id"]) in ids]
    before_per_way=Counter(e["osm_way_id"] for e in existing)
    after_per_way=Counter(e["osm_way_id"] for e in edges)
    for feature in candidates:
        edge=feature["properties"]
        a=edge["from_node_id"]
        assert components[a]==components[edge["to_node_id"]]
        edge["component_id"]=components[a]
        category,basis=admission(edge["osm_tags"],after_per_way[edge["osm_way_id"]])
        edge["walking_admission"]=category
        edge["walking_basis"]=basis
    assert all(retained(e) for e in edges)
    stats=validate_graph(nodes,edges)
    original=index(read(FOLDER/"sinchon_osm_expanded.json"))
    review=[]
    for (kind,osm_id),way in original.items():
        if kind!="way":continue
        tags=way.get("tags",{})
        was,remains=before_per_way[osm_id],after_per_way[osm_id]
        verdict,reason=admission(tags,remains)
        if remains==was and remains and verdict=="permitted":continue
        if was>remains:
            reason="removed_restricted_edges"+("|"+reason if reason else "")
            if not remains:verdict="prohibited"
        review.append({"osm_way_id":osm_id,"type":tags.get("highway"),"area":tags.get("area"),
            "version":way["version"],"timestamp":way["timestamp"],"foot":tags.get("foot"),"access":tags.get("access"),
            "sidewalk":tags.get("sidewalk"),"crossing":tags.get("crossing"),
            "before_edges":was,"after_edges":remains,"classification":verdict,"reason":reason,
            "osm_tags":json.dumps(tags,ensure_ascii=False,sort_keys=True)})
    write_csv(OUTPUT/"map_nodes.csv",nodes)
    write_csv(OUTPUT/"map_edges.csv",[{**e,"osm_tags":json.dumps(e["osm_tags"],ensure_ascii=False,sort_keys=True)} for e in edges])
    write_csv(OUTPUT/"excluded_way_review.csv",review)
    (OUTPUT/"walk_network.geojson").write_text(json.dumps({**baseline,"features":candidates},
        ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
    write_json("phase5_graph_validation.json",{
        "baseline":baseline_stats,"candidate":stats,
        "removed_edges":len(existing)-len(edges),"removed_nodes":len(raw_nodes)-len(nodes),
        "removed_edge_ids":sorted({e["edge_id"] for e in existing}-{e["edge_id"] for e in edges}),
        "new_edges":0,"blocked_edges_in_candidate":0,"source_queries":sources,"targeted_objects":count,
        "review_classifications":dict(Counter(r["classification"] for r in review)),
        "walking_basis":dict(Counter(e["walking_basis"] for e in edges)),
        "snapshot_at":baseline.get("snapshot_at"),"policy":"remove explicitly blocked, restricted or conditional edges; no inferred connectors",
    })
    print(json.dumps({"baseline":baseline_stats,"candidate":stats,"removed_edges":len(existing)-len(edges)}))
if __name__=="__main__":
    main()
