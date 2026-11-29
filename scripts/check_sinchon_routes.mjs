import fs from "node:fs";
import { planRoute } from "../app/routing.ts";

const phase1 = new URL("../data/phase1/", import.meta.url);
const output = new URL("sinchon-expansion/processed/", phase1);
const read = url => JSON.parse(fs.readFileSync(url, "utf8"));
function network(url) {
  const points = new Map();
  const edges = read(url).features.map(({geometry, properties:p})=>{
    const ids = [String(p.from_node_id), String(p.to_node_id)];
    ids.forEach((id,i)=>points.set(id,{
      id,kind:"node",position:geometry.coordinates[i],component:p.component_id,
    }));
    return {id:p.edge_id,from:ids[0],to:ids[1],distance:p.distance_m,highway:p.highway,
      source:p.source,access:p.pedestrian_access,tags:p.osm_tags,status:p.verification_status??"unverified",
      wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,slope:p.slope==="unknown"?null:p.slope};
  });
  return {points:[...points.values()],edges};
}
const legacy=network(new URL("walk_network.geojson",phase1));
const candidate=network(new URL("walk_network.geojson",output));
const landmarks = {
  yonsei:{id:"5799952872", name:"Yonsei main gate", position:[126.9368064,37.5604517],kind:"gate"},
  sinchon:{id:"3404915395",name:"Sinchon Line 2 exit 3",position:[126.9370061,37.5555878],kind:"exit"},
  yonseiro:{id:"357937479",name:"Yonsei-ro Star Plaza stop",position:[126.9367833,37.5565333],kind:"representative_stop"},
  ewha:{id:"3404904818",name:"Ewha Line 2 exit 1",position:[126.9456142,37.5568458],kind:"exit"},
  sogang:{id:null,name:"Sogang main gate",position:null,kind:"unconfirmed_gate"},
  sogangApproach:{id:"9958202193",name:"Sogang gate area approach",position:[126.937961,37.5514949],kind:"diagnostic_only"},
};
const distance=(a,b)=>Math.hypot((a[0]-b[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),(a[1]-b[1])*111132);
function describe(mark){
  if(!mark.position)return {...mark,node:null,nearest:null};
  const nearest=candidate.points.reduce((best,p)=>
    distance(mark.position,p.position)<distance(mark.position,best.position)?p:best);
  const exact=candidate.points.find(p=>p.id===mark.id);
  return {...mark,node:exact?.id??null,component:exact?.component??null,
    nearest:nearest.id,nearestComponent:nearest.component,meters:+distance(mark.position,nearest.position).toFixed(1),
    incident:candidate.edges.filter(e=>e.from===mark.id||e.to===mark.id).map(e=>({id:e.id,type:e.highway,access:e.access}))};
}
const profiles=[
 ["normal",{}],["avoid_steps",{allowSteps:false}],["wheelchair_verified_tags",{allowSteps:false,wheelchair:true}],
];
const pairs=[["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
 ["D","yonsei","sogang"],["E","yonsei","ewha"],["C-diagnostic","sinchon","sogangApproach"],["D-diagnostic","yonsei","sogangApproach"]];
const strict={...candidate,edges:candidate.edges.filter(e=>e.wheelchair===true)};
function result(net,from,to,options){
  const out=planRoute(net,from??"missing:from",to??"missing:to",options);
  if(!out.primary)return {success:false,reason:out.reason};
  const {distance,nodes,segments,constraints,level}=out.primary;
  return {success:true,distance,nodes:nodes.length,edges:segments.length,steps:constraints.steps,
    wheelchairUnknown:constraints.unknownWheelchair,slopeUnknown:constraints.unknownSlope,
    accessReview:constraints.accessReview,level,edgeIds:segments.map(s=>s.id)};
}
const tested=pairs.flatMap(([id,a,b])=>profiles.map(([profile,options])=>({
  id,from:a,to:b,profile,...result(profile==="wheelchair_verified_tags"?strict:candidate,landmarks[a].id,landmarks[b].id,options),
})));
const regression={legacy:result(legacy,"4421562840","4421552537",{}),
  expanded:result(candidate,"4421562840","4421552537",{})};
const audit={landmarks:Object.fromEntries(Object.entries(landmarks).map(([name,mark])=>[name,describe(mark)])),tested,regression};
fs.writeFileSync(new URL("route_validation.json",output),JSON.stringify(audit,null,2)+"\n");
console.log(JSON.stringify({tests:tested.length,successful:tested.filter(t=>t.success).length,
  regressionDistance:regression.expanded.distance},null,2));
