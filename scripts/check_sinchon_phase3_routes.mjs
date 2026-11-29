import assert from "node:assert/strict";
import fs from "node:fs";
import { planRoute } from "../app/routing.ts";

const dir = new URL("../data/phase1/sinchon-expansion/", import.meta.url);
const candidate = new URL("phase3/",dir);
const read = (name,base=dir) => JSON.parse(fs.readFileSync(new URL(name,base),"utf8"));
const baseline = read("processed/route_validation.json");
const collection = read("walk_network.geojson",candidate);
const points = new Map();
const edges = collection.features.map(({geometry,properties:p})=>{
  const ids = [String(p.from_node_id),String(p.to_node_id)];
  ids.forEach((id,i)=>{
    const node={id,kind:"node",position:geometry.coordinates[i],component:p.component_id};
    if(points.has(id))assert.deepEqual(points.get(id),node);
    points.set(id,node);
  });
  return {id:p.edge_id,from:ids[0],to:ids[1],distance:p.distance_m,highway:p.highway,source:p.source,
    wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,slope:p.slope==="unknown"?null:p.slope,
    access:p.pedestrian_access,tags:p.osm_tags,status:p.verification_status};
});
const graph={points:[...points.values()],edges};
const verified={...graph,edges:edges.filter(e=>e.wheelchair===true)};
const gate=Object.values(read("kakao-landmark-references.json",candidate)).flat().find(p=>p.id==="10043389");
assert(gate,"Sogang reference is missing");
const nearest=(position,predicate=()=>true)=>graph.points.filter(predicate).map(p=>{
  const d=Math.hypot((p.position[0]-position[0])*88200,(p.position[1]-position[1])*111132);
  return {id:p.id,component:p.component,position:p.position,meters:+d.toFixed(1)};
}).sort((a,b)=>a.meters-b.meters)[0];
const gatePosition=[Number(gate.x),Number(gate.y)];
const ewhaNearby=edges.find(e=>e.id==="1490880058:0");
assert(ewhaNearby?.highway==="footway"&&ewhaNearby.from==="13663812073");
const landmarks={...baseline.landmarks,
  sogang:{name:"Sogang main gate",kind:"gate_location_only",id:null,placeId:gate.id,position:gatePosition,
    source:"https://place.map.kakao.com/"+gate.id,node:null,component:null,nearest:nearest(gatePosition)},
  ewhaApproach:{name:"Ewha area ground-level walking reference",kind:"diagnostic_only",
    id:ewhaNearby.from,node:ewhaNearby.from,component:points.get(ewhaNearby.from).component,
    position:points.get(ewhaNearby.from).position,source:"https://www.openstreetmap.org/way/1490880058"},
};
assert(!points.has(landmarks.ewha.id),"Exit is no longer isolated from the exported graph");
const options={normal:{},avoid_steps:{allowSteps:false},wheelchair_verified_tags:{wheelchair:true,allowSteps:false}};
function run(from,to,profile="normal"){
  const r=planRoute(profile==="wheelchair_verified_tags"?verified:graph,from??"unmapped:from",to??"unmapped:to",options[profile]);
  if(!r.primary)return {success:false,reason:r.reason};
  const {distance,nodes,segments,constraints,level}=r.primary;
  return {success:true,distance,nodes:nodes.length,edges:segments.length,
    steps:constraints.steps,wheelchairUnknown:constraints.unknownWheelchair,slopeUnknown:constraints.unknownSlope,
    accessReview:constraints.accessReview,level,edgeIds:segments.map(s=>s.id)};
}
const tested=baseline.tested.map(old=>{
  const {id,from,to,profile,...previous}=old;
  const current=run(landmarks[from].node,landmarks[to].node,profile);
  assert.deepEqual(current,previous,id+" "+profile);
  return {id,from,to,profile,...current,phase2:{success:previous.success,distance:previous.distance,reason:previous.reason}};
});
const regression=run("4421562840","4421552537");
assert.deepEqual(regression,baseline.regression.expanded);
assert.equal(tested.find(r=>r.id==="A"&&r.profile==="normal").distance,557.288961);
assert.equal(tested.filter(r=>r.id.length===1).length,15);
const diagnostic=Object.keys(options).map(profile=>({id:"B-ground-reference",profile,
  ...run(landmarks.sinchon.node,landmarks.ewhaApproach.node,profile)}));
function write(name,payload){fs.writeFileSync(new URL(name,candidate),JSON.stringify(payload,null,2)+"\n");}
write("phase3_route_validation.json",{landmarks,tested,diagnostic,regression});
function feature(id,geometry,properties){return {type:"Feature",id,geometry,properties};}
const values=Object.entries(landmarks).filter(([,m])=>m.position);
write("landmark_connections.geojson",{type:"FeatureCollection",attribution:"OpenStreetMap contributors; Kakao location reference",
 features:values.map(([id,m])=>feature(id,{type:"Point",coordinates:m.position},{
  name:m.name,kind:m.kind,node:m.node,component:m.component??null,graph_node_confirmed:!!m.node,
  ...(m.source?{source:m.source}:{}),
 }))});
write("missing_links.geojson",{type:"FeatureCollection",note:"Diagnostic markers only. No inferred links, no route edges.",
 features:[
  ...["ewha","sogang"].map(id=>feature(id,{type:"Point",coordinates:landmarks[id].position},{
    kind:"unmapped_landmark",name:landmarks[id].name,reason:id==="ewha"?"No OSM way shares the exit node":"Gate POI has no verified walk-node cross-reference"})),
  feature("ewha-nearest",{type:"Point",coordinates:points.get(landmarks.ewha.nearest).position},
    {kind:"nearest_unconnected_node",node:landmarks.ewha.nearest,component:landmarks.ewha.nearestComponent}),
  ...["ewhaApproach","sogangApproach"].map(id=>feature(id,{type:"Point",coordinates:landmarks[id].position},
    {kind:"ground_reference_only",node:landmarks[id].node})),
 ]});
console.log(JSON.stringify({officialTests:15,regression:regression.distance,
  groundReferenceDistance:diagnostic[0].distance,gateNearestMeters:landmarks.sogang.nearest.meters}));
