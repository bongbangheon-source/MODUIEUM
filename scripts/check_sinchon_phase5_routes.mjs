import assert from "node:assert/strict";
import fs from "node:fs";
import { planRoute } from "../app/routing.ts";
import { assessWheelchair, uncertaintySummary, wheelchairModes } from "../app/wheelchair.ts";

const base=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=file=>JSON.parse(fs.readFileSync(new URL(file,base),"utf8"));
const write=(file,data)=>fs.writeFileSync(new URL("phase5/"+file,base),JSON.stringify(data,null,2)+"\n");
const previous=read("phase3/phase3_route_validation.json");
const collection=read("phase5/walk_network.geojson");
const points=new Map(),raw=new Map();
const edges=collection.features.map(({geometry,properties:p})=>{
  const ids=[String(p.from_node_id),String(p.to_node_id)];
  ids.forEach((id,i)=>{
    const node={id,kind:"node",position:geometry.coordinates[i],component:p.component_id};
    if(points.has(id))assert.deepEqual(points.get(id),node);
    points.set(id,node);
  });
  const e={id:p.edge_id,from:ids[0],to:ids[1],distance:p.distance_m,highway:p.highway,
    wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,slope:p.slope==="unknown"?null:p.slope,
    access:p.pedestrian_access,tags:p.osm_tags,source:p.source,status:p.verification_status,snapshotAt:collection.snapshot_at};
  assert(!["prohibited","restricted","conditional_review"].includes(e.access));
  assert(!raw.has(e.id));
  raw.set(e.id,e);
  return e;
});
const graph={points:[...points.values()],edges};
const modes={normal:{},avoid_steps:{allowSteps:false},
  ...Object.fromEntries(Object.keys(wheelchairModes).map(mode=>[mode,{wheelchair:true,wheelchairMode:mode}]))};
const pairs=[["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
  ["D","yonsei","sogang"],["E","yonsei","ewha"],
  ["B-diagnostic","sinchon","ewhaApproach"],["C-diagnostic","sinchon","sogangApproach"],["D-diagnostic","yonsei","sogangApproach"]];
const landmarks=Object.fromEntries(Object.entries(previous.landmarks).map(([key,mark])=>{
  const node=points.get(mark.node);
  const nearest=mark.nearest&&points.get(typeof mark.nearest==="string"?mark.nearest:mark.nearest.id);
  return [key,{...mark,node:node?.id??null,component:node?.component??null,
    nearestComponent:nearest?.component??null}];
}));
assert(!landmarks.ewha.node&&!landmarks.sogang.node);
function testRoute(from,to,mode){
  const result=planRoute(graph,from??"unmapped:origin",to??"unmapped:destination",modes[mode]);
  const route=result.primary;
  if(!route)return {success:false,reason:result.reason};
  const parts=route.segments.map(s=>({distance:s.distance,evidence:s.evidence??assessWheelchair(raw.get(s.id))}));
  const uncertainty=route.uncertainty??uncertaintySummary(parts);
  const blocked=route.segments.some(s=>["prohibited","restricted","conditional_review"].includes(s.access));
  assert(!blocked);
  if(modes[mode].wheelchair)assert(!uncertainty.blocked&&route.constraints.steps===0);
  if(mode==="verified")assert.equal(uncertainty.unknownDistance,0);
  return {success:true,distance:route.distance,nodes:route.nodes.length,edges:route.segments.length,
    steps:route.constraints.steps,pedestrianBlockedIncluded:blocked,wheelchairBlockedIncluded:uncertainty.blocked,
    unknownDistance:uncertainty.unknownDistance,unknownRatio:uncertainty.unknownRatio,score:uncertainty.score,
    level:route.level,edgeIds:route.segments.map(s=>s.id)};
}
const tested=pairs.flatMap(([id,from,to])=>Object.keys(modes).map(mode=>({
  id,from,to,mode,...testRoute(landmarks[from].node,landmarks[to].node,mode)})));
const regression={campus:testRoute("4421562840","4421552537","normal"),
  sinchon:testRoute("5799952872","3404915395","normal")};
assert.equal(regression.campus.distance,previous.regression.distance);
assert.deepEqual(regression.campus.edgeIds,previous.regression.edgeIds);
assert.equal(regression.sinchon.distance,557.288961);
assert.deepEqual(regression.sinchon.edgeIds,previous.tested.find(r=>r.id==="A"&&r.profile==="normal").edgeIds);
assert.equal(tested.filter(r=>r.id.length===1).length,30);
write("phase5_route_validation.json",{snapshot:collection.snapshot_at,landmarks,tested,regression});
const diagnostic=["ewha","sogang","ewhaApproach","sogangApproach"].map(id=>{
  const m=landmarks[id];
  return {type:"Feature",id,geometry:{type:"Point",coordinates:m.position},properties:{
    kind:m.kind,node:m.node,component:m.component,source:m.source??"https://www.openstreetmap.org/node/3404904818"}};
});
write("missing_connections.geojson",{type:"FeatureCollection",
  attribution:"OpenStreetMap contributors; Kakao location reference",
  note:"Diagnostic point markers only. No inferred connection.",features:diagnostic});
const take=(id,mode)=>tested.find(r=>r.id===id&&r.mode===mode);
console.log(JSON.stringify({officialTests:30,campus:regression.campus.distance,A:regression.sinchon.distance,
  summary:Object.fromEntries(pairs.map(([id])=>[id,Object.fromEntries(Object.keys(modes).map(mode=>{
    const result=take(id,mode);return [mode,result.success?[result.distance,result.nodes,result.edges,result.unknownRatio,result.score]:result.reason];
  }))]))},null,1));
