import test from "node:test";
import assert from "node:assert/strict";
import {prepareRouting} from "../app/routing.ts";
import {auditTier2, createRoutingModel, resolveEntrances, stagedRoute, validateParameters, routeCost} from "../scripts/phase6_routes.mjs";

const points=["a","x","b","c","d","z"].map((id,i)=>({id,position:[126+i*.0001,37],kind:"node"}));
const edge=(id,from,to,distance,extra={})=>({id,from,to,distance,highway:"footway",access:"yes",
  wheelchair:true,slope:1,source:"fixture",tags:{},...extra});
const graph={points,edges:[edge("ab","a","b",4),edge("ax","a","x",1),edge("xb","x","b",1),
  edge("bc","b","c",4),edge("cd","c","d",1),edge("ac","a","c",1,{access:"prohibited"}),
  edge("xc","x","c",1,{wheelchair:false}),edge("xd","x","d",1,{highway:"steps"})]};
const params={alpha:1,beta:0,gamma:0,delta:.2,snapRadiusMeters:50,maxSnapCandidates:3,entrancePreferenceWeight:1};

test("multi-source search preserves feasible distance/cost labels; A* agrees with Dijkstra",()=>{
  const r=prepareRouting(graph,{wheelchair:true,wheelchairMode:"balanced"});
  const cost = ({edge})=>edge.distance*(edge.id==="xb"?10:1);
  assert.equal(r.route(["z","a"],["d","c"]).distance,6);
  assert.equal(r.route(["a"],["d"],7,cost).distance,7);
  assert.equal(r.route(["a"],["d"],9,cost).distance,9);
  assert.deepEqual(r.route(["a"],["d"],7,cost,true).segments.map(e=>e.id),["ax","xb","bc","cd"]);
  assert(!r.route(["z"],["d"]));
  const zeroCost = ({edge})=>edge.id==="ab"?0:edge.distance;
  assert.deepEqual(r.route(["a"],["c"],10,zeroCost,true).segments.map(e=>e.id),["ab","bc"]);
});

test("endpoints require explicit evidence and deduplicate before entry cap",()=>{
  const verified={id:"b",source:"OSM",priority:2,distance:4};
  const out=resolveEntrances([{id:"x",priority:100,distance:1},verified,verified],new Set(["x","b"]),params);
  assert.deepEqual(out.map(e=>e.id),["b"]);
  assert.throws(()=>validateParameters({...params,alpha:-1}));
  assert.throws(()=>validateParameters({...params,delta:Infinity}));
  assert.throws(()=>routeCost(1,{u:2,m:0,x:0},params));
  assert.equal(routeCost(10,{u:.5,m:0,x:0},params),15);
});

test("a Tier 2 way requires matching shared OSM IDs, permission and compatible layer",async()=>{
  const net=new Map([["1",{id:"1",position:[126,37],component:1,tags:{}}],
    ["2",{id:"2",position:[126.0001,37],component:2,tags:{}}],
    ["3",{id:"3",position:[126.0002,37],component:1,tags:{}}],
    ["4",{id:"4",position:[126.0003,37],component:2,tags:{}}]]);
  const existing=[edge("10:0","1","3",18,{walkingAdmission:"permitted"}),
    edge("11:0","2","4",18,{walkingAdmission:"permitted"})];
  const base={id:13,nodes:[1,2],tags:{highway:"service",foot:"yes"},
    geometry:[{lon:126,lat:37},{lon:126.0001,lat:37}]};
  const copies=[base,{...base,id:14,tags:{highway:"service"}},
    {...base,id:15,tags:{highway:"service",foot:"yes",bridge:"yes"}},
    {...base,id:16,nodes:[1,99]},{...base,id:17,tags:{highway:"service",foot:"no"}}];
  const {additions}=auditTier2(net,existing,copies);
  assert.deepEqual(additions.map(e=>e.id),["13:0"]);
  const core=createRoutingModel(net,existing,"walk");
  const expanded=createRoutingModel(net,[...existing,...additions],"walk",false);
  const row={id:"example",from:"1",to:"2",fromPosition:net.get("1").position,toPosition:net.get("2").position};
  let externalCalled=false;
  const answer=await stagedRoute(row,params,{core,expanded},()=>{externalCalled=true;});
  assert.equal(answer.tier,2);
  assert.equal(externalCalled,false);
  assert.deepEqual(answer.local.edgeIds,["13:0"]);
  const failure=await stagedRoute(row,params,{core,expanded:core},()=>{throw new Error("provider failed");});
  assert.equal(failure.tier,4);
  assert.equal(failure.external,null);
});
