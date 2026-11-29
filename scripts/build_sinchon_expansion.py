"""Build and audit an offline Sinchon candidate without changing the active graph."""
import hashlib
import json
from collections import Counter
from pathlib import Path

from scripts.build_walk_network import (ATTRIBUTION, LICENSE, ROOT, SOURCE, HIGHWAYS, analyze,
                                build, in_pilot, read_json, write_csv)

FOLDER = ROOT / "data" / "phase1" / "sinchon-expansion"
VEHICLE = {"residential","unclassified","tertiary","secondary","primary","primary_link","secondary_link","track","cycleway"}
VERIFIED_FOOT = {"yes","designated","official","permissive"}
# Public ground-level walking scope. Unqualified interior corridors/elevators stay in the source audit.
ADMITTED = HIGHWAYS | VEHICLE | {"corridor", "elevator"}
METADATA = ("version","timestamp","changeset","uid","user")

def validate(payload, require_meta=False):
    if not isinstance(payload,dict) or payload.get("remark") or not isinstance(payload.get("elements"),list):
        raise ValueError("Incomplete or invalid Overpass response")
    indexed = {}
    points = {}
    for item in payload["elements"]:
        key = item["type"],item["id"]
        if key in indexed or key[0] not in {"node","way","relation"} or not isinstance(key[1],int) or key[1]<=0:
            raise ValueError(f"Duplicate or invalid OSM object {key}")
        if require_meta and (any(field not in item for field in METADATA) or
                             not isinstance(item["version"],int) or item["version"]<1):
            raise ValueError(f"Missing OSM metadata on {key}")
        indexed[key]=item
        if key[0]=="way":
            ids,geometry=item["nodes"],item.get("geometry",[])
            if len(ids)<2 or len(ids)!=len(geometry) or any(not isinstance(p,dict) for p in geometry):
                raise ValueError(f"Incomplete way geometry on {key}")
            coords=zip(ids,geometry)
        elif key[0]=="node":
            coords=[(key[1],item)]
        else:
            if not item.get("members"):
                raise ValueError(f"Missing relation members on {key}")
            continue
        for node,p in coords:
            xy=(p["lon"],p["lat"])
            if not (-180<=xy[0]<=180 and -90<=xy[1]<=90) or points.setdefault(node,xy)!=xy:
                raise ValueError(f"Inconsistent coordinate on node {node}")
    if not points or not any(kind=="way" for kind,_ in indexed):
        raise ValueError("No usable OSM ways")
    if require_meta and not (payload.get("generator") and payload.get("osm3s",{}).get("timestamp_osm_base")):
        raise ValueError("Missing snapshot provenance")
    return indexed,points

def eligible(way,legacy):
    tags=way.get("tags",{})
    highway=tags.get("highway")
    if tags.get("area")=="yes" or highway not in ADMITTED:
        return False
    if highway in VEHICLE|{"corridor","elevator"}:
        return way["id"] in legacy or tags.get("foot") in VERIFIED_FOOT
    return True

def compare(old,new,old_points,new_points):
    groups=Counter()
    changes=[]
    for key in sorted(old.keys()|new.keys()):
        a,b=old.get(key),new.get(key)
        fields=[]
        if a is None:
            state="added"
        elif b is None:
            state="missing"
        else:
            fields=[name for name in ("tags","nodes","geometry") if a.get(name)!=b.get(name)]
            va,vb=a.get("version"),b.get("version")
            state=("conflict" if va is not None and vb is not None and (vb<va or vb==va and fields)
                   else "changed" if fields else "identical")
            if va is not None and vb is not None and vb>va:
                groups["newer_version"]+=1
        groups[state]+=1
        if state!="identical":
            changes.append({"type":key[0],"id":key[1],"state":state,"old_version":a and a.get("version"),
                "new_version":b and b.get("version"),"changed_fields":"|".join(fields)})
    shared=old_points.keys()&new_points.keys()
    return dict(groups), changes, {"shared":len(shared),"added":len(new_points.keys()-old_points),
        "missing":len(old_points.keys()-new_points),"coordinate_changes":sum(old_points[n]!=new_points[n] for n in shared)}

def snapshot_stats(payload,index,points):
    return {"objects":dict(Counter(kind for kind,_ in index)),"unique_object_keys":len(index),
        "coordinate_node_ids":len(points),"bbox":[min(x for x,y in points.values()),min(y for x,y in points.values()),max(x for x,y in points.values()),max(y for x,y in points.values())],
        "highway_by_way":dict(Counter(x.get("tags",{}).get("highway","unknown") for (kind,_),x in index.items() if kind=="way")),
        "tags_by_type":{tag:dict(Counter(kind for (kind,_),x in index.items() if tag in x.get("tags",{})))
            for tag in ("wheelchair","incline","width","surface","smoothness","crossing","entrance","barrier","kerb","step:height","level","layer","foot","access")},
        "elevator_by_type":dict(Counter(kind for (kind,_),x in index.items() if x.get("tags",{}).get("highway")=="elevator")),
        "subway_entrances":sum(x.get("tags",{}).get("railway")=="subway_entrance" for x in index.values()),
        "snapshot_at":payload["osm3s"]["timestamp_osm_base"],"generator":payload["generator"],"format_version":payload["version"]}

def blocked_at_node(item):
    tags=item.get("tags",{})
    if "foot:conditional" in tags or "access:conditional" in tags:
        return "conditional_review"
    access=tags.get("foot",tags.get("access"))
    if access=="no" or tags.get("locked")=="yes":
        return "prohibited"
    if access in {"private","customers","destination","delivery","permit"}:
        return "restricted"
    return None

def main():
    candidates=sorted(FOLDER.glob("*.json"))
    if len(candidates)!=1:
        raise SystemExit("Expected exactly one source JSON in the expansion directory")
    source=candidates[0]
    old=read_json(ROOT/SOURCE)
    new=read_json(source)
    oi,op=validate(old)
    ni,np=validate(new,require_meta=True)
    counts,changes,nodes_diff=compare(oi,ni,op,np)
    if counts.get("conflict"):
        raise ValueError("Conflicting OSM versions need manual review")
    legacy={key[1] for key,e in oi.items() if key[0]=="way"
            and e.get("tags",{}).get("highway") in HIGHWAYS and e.get("tags",{}).get("area")!="yes"}
    ways=[e for (kind,_),e in ni.items() if kind=="way"]
    admitted=[w for w in ways if eligible(w,legacy)]
    excluded=Counter("area" if w.get("tags",{}).get("area")=="yes" else w.get("tags",{}).get("highway","unknown")
                     for w in ways if not eligible(w,legacy))
    coordinates,nodes,edges,_,skipped,_,_=build(admitted,({},{}),accepted_highways=ADMITTED,source=source.name)
    components,sizes,isolates,dangling,coincident,shared,pairs,_=analyze(nodes,edges,coordinates)
    restricted_nodes={key[1]:reason for key,e in ni.items() if key[0]=="node" and (reason:=blocked_at_node(e))}
    # The production engine does not model turn relations. Refuse pedestrian-specific restrictions
    # rather than silently dropping them; the current payload contains only generic restrictions.
    foot_rel=[key[1] for key,e in ni.items() if key[0]=="relation" and
              ("restriction:foot" in e.get("tags",{}) or "restriction:foot:conditional" in e.get("tags",{}))]
    if foot_rel:
        raise ValueError(f"Pedestrian turn restrictions require review: {foot_rel}")
    wheelchair_blocked={key[1] for key,e in ni.items() if key[0]=="node" and e.get("tags",{}).get("wheelchair")=="no"}
    features=[]
    blocked_edges=0
    for edge in edges:
        a,b=edge["from_node_id"],edge["to_node_id"]
        reasons=[restricted_nodes[n] for n in (a,b) if n in restricted_nodes]
        if reasons and edge["pedestrian_access"] not in {"prohibited","restricted","conditional_review"}:
            edge["pedestrian_access"]=min(reasons,key=("prohibited","restricted","conditional_review").index)
            blocked_edges+=1
        if a in wheelchair_blocked or b in wheelchair_blocked:
            edge["wheelchair"]="no"
        edge["node_restrictions"]="|".join(str(n) for n in (a,b) if n in restricted_nodes or n in wheelchair_blocked)
        edge["component_id"]=components[a]
        edge["verification_status"]="unverified"
        assert a in nodes and b in nodes and components[a]==components[b]
        features.append({"type":"Feature","id":edge["edge_id"],"geometry":{"type":"LineString","coordinates":[coordinates[a],coordinates[b]]},"properties":edge})
    assert len({e["edge_id"] for e in edges})==len(edges)
    node_rows=[{"osm_node_id":node,"longitude":coordinates[node][0],"latitude":coordinates[node][1],
        "zone":"pilot_review" if in_pilot(coordinates[node]) else "surrounding","component_id":components[node],
        "source":source.name,"verification_status":"unverified"} for node in sorted(nodes)]
    output=FOLDER/"processed"
    output.mkdir(exist_ok=True)
    write_csv(output/"map_nodes.csv",node_rows)
    write_csv(output/"map_edges.csv",[{**e,"osm_tags":json.dumps(e["osm_tags"],ensure_ascii=False,sort_keys=True)} for e in edges])
    write_csv(output/"object_changes.csv",changes)
    def write(name,value,indent=None):
        (output/name).write_text(json.dumps(value,ensure_ascii=False,indent=indent)+"\n",encoding="utf-8")
    write("walk_network.geojson",{"type":"FeatureCollection","attribution":ATTRIBUTION,"license":LICENSE,
        "snapshot_at":new["osm3s"]["timestamp_osm_base"],"features":features})
    write("graph_validation.json",{"source":source.name,"sha256":hashlib.sha256(source.read_bytes()).hexdigest(),
        "old_sha256":hashlib.sha256((ROOT/SOURCE).read_bytes()).hexdigest(),"bytes":source.stat().st_size,
        "old":snapshot_stats(old,oi,op),"expanded":snapshot_stats(new,ni,np),"objects_diff":counts,"nodes_diff":nodes_diff,
        "legacy_way_versions_available":sum("version" in e for e in oi.values()),"excluded_ways":dict(excluded),
        "skipped_segments":dict(skipped),"nodes":len(nodes),"edges":len(edges),"components":len(sizes),"largest":max(sizes),
        "isolates":len(isolates),"dangling_nodes":dangling,"coincident_distinct_components":coincident,"shared_nodes":shared,
        "repeated_undirected_pairs":sum(v>1 for v in pairs.values()),"node_restricted_edges":blocked_edges,
        "edge_highways":dict(Counter(e["highway"] for e in edges)),"edge_access":dict(Counter(e["pedestrian_access"] for e in edges)),
        "unknown":{key:sum(e[key]=="unknown" for e in edges) for key in ("wheelchair","slope","step_height","width","surface")}},2)
    print(f"{len(nodes)} nodes, {len(edges)} edges, {len(sizes)} components")
if __name__=="__main__":
    main()
