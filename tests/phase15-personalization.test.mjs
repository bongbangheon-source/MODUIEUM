import assert from "node:assert/strict";
import {test} from "node:test";
import {evidenceCoverage,rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";
import {indexedOutdoorEdges,outdoorCandidates} from "../app/outdoor-routing.ts";
const node=(id,x,y)=>({id,position:[x,y],kind:"node"});
const points=new Map([["a",node("a",126.93,37.55)],["b",node("b",126.932,37.55)],["c",node("c",126.98,37.56)]]);
const edges=[{id:"e",from:"a",to:"b",distance:176,highway:"footway",tags:{},access:"yes"},
  {id:"remote",from:"c",to:"c",distance:1,highway:"footway",tags:{},access:"yes"}];
test("indexed snap agrees with full scan near a cell boundary",()=>{
  const point=[126.931,37.5501];
  const indexed=indexedOutdoorEdges(edges,points,point);
  assert.equal(indexed.size,1);
  assert.deepEqual(outdoorCandidates(point,indexed,points,{wheelchair:true}),
    outdoorCandidates(point,new Map(edges.map(e=>[e.id,e])),points,{wheelchair:true}));
});
const route=(id,distance,offset,extra={})=>({id,distance,seconds:distance,profile:"wheelchair",
  geometry:[[126.93,37.55],[126.931+offset,37.551]],originConnected:true,destinationConnected:true,unknownRatio:1,...extra});
test("recorded properties may coexist with unresolved distance and count once",()=>{
  const recorded=attribute=>({attribute,state:"recorded",sourceIds:["osm"],values:["yes"]});
  const s={length:100,knownRisk:0,evidenceQuality:.8,accessibilityEvidence:[recorded("steps"),recorded("surface")],
    unknownRiskIndicators:["width"],userConstraintCompatibility:"unknown"};
  const evidence=evidenceCoverage(route("a",100,0,{segmentRisks:[s]}));
  assert.equal(evidence.anyRecordedMeters,100);
  assert.equal(evidence.unresolvedMeters,100);
  assert.equal(evidence.byAttribute.surface.meters,100);
  assert.equal(evidence.estimatedRisk,null);
  assert.equal(evidence.fieldVerified,false);
});
test("shortest and evidence strategies reorder without admitting a stair or upgrading endpoints",()=>{
  const short=route("short",100,0);
  const rich=route("rich",130,.003,{segmentRisks:[{length:130,knownRisk:0,evidenceQuality:.95,
    accessibilityEvidence:[],unknownRiskIndicators:["width"],userConstraintCompatibility:"unknown"}]});
  const blocked=route("blocked",1,.008,{knownSteps:true});
  assert.equal(rankWheelchairRoutes([short,rich,blocked],"distance_first").routes[0].id,"short");
  assert.equal(rankWheelchairRoutes([short,rich,blocked],"uncertainty_minimized").routes[0].id,"rich");
  assert.deepEqual(rankWheelchairRoutes([short,rich,blocked],"balanced",false).routes.map(r=>r.id),["short"]);
});