import assert from "node:assert/strict";
import {test} from "node:test";
import {rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";
import {prepareRouting} from "../app/routing.ts";
import {rankedAnswer,rankingIntent} from "../app/ranked-route-chat.ts";

const route=(id,extra={})=>({
  id,source:"phase55",profile:"wheelchair",geometry:[[126.937,37.55],[126.938,37.551]],
  distance:120,seconds:160,unknownRatio:1,originConnected:true,destinationConnected:true,
  warnings:[],attribution:"OSM",knownSteps:false,evidenceScore:1,...extra,
});
test("one admissible route is visible and a hard violation cannot rank",()=>{
  const result=rankWheelchairRoutes([route("blocked",{knownSteps:true}),route("one")]);
  assert.equal(result.summary.hardRejected,1);
  assert.equal(result.routes[0].id,"one");
  assert.equal(result.routes[0].ranking.rank,1);
  assert.ok(result.routes[0].ranking.score<=40);
  assert.equal(result.routes[0].ranking.coverage,0);
});
test("duplicate geometry collapses; a missing endpoint ranks separately",()=>{
  const same=route("a");
  const dup=route("b");
  const approach=route("c",{destinationConnected:false,geometry:[[126.937,37.55],[126.937,37.5515]]});
  const result=rankWheelchairRoutes([approach,dup,same]);
  assert.deepEqual(result.routes.map(r=>[r.id,r.ranking.grade,r.ranking.rank]),[["a","A",1],["c","B",1]]);
  assert.equal(result.summary.duplicates[0].overlap,1);
  assert.deepEqual(result.routes,rankWheelchairRoutes([same,dup,approach]).routes);
  assert.equal(rankedAnswer("shortest",result.routes).routeId,"a");
  assert.equal(rankedAnswer("alternative",result.routes).routeId,undefined);
  assert.equal(rankingIntent("이 경로에서 확인되지 않은 부분이 어디야?"),"explain");
  assert.equal(rankingIntent("연세대에서 신촌역까지 휠체어로 가고 싶어"),null);
});
test("bounded edge omissions reuse directional and wheelchair exclusions",()=>{
  const points=[[0,0],[1,0],[1,1],[2,0],[1,-1]].map((position,i)=>({id:String(i),position,kind:"node",name:String(i),source:"test"}));
  const edge=(from,to,distance,highway="footway")=>({id:from+"-"+to,from:String(from),to:String(to),distance,
    highway,access:"yes",wheelchair:null,slope:null,tags:{"oneway:foot":"yes"},source:"test"});
  const edges=[edge(0,1,3),edge(1,3,3),edge(0,2,4),edge(2,3,4),edge(0,4,1,"steps"),edge(4,3,1)];
  const router=prepareRouting({points,edges},{wheelchair:true,personalized:true,wheelchairMode:"balanced",maxDistance:8});
  assert.deepEqual(router.candidates("0","3").map(r=>r.nodes),[["0","1","3"],["0","2","3"]]);
  assert.deepEqual(router.candidates("3","0"),[]);
});
