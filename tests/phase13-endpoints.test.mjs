import assert from "node:assert/strict";
import {test} from "node:test";
import {phase8Endpoint} from "../app/phase8-endpoints.ts";
import {phase8Facilities} from "../app/phase8-facilities.ts";
import {entranceOpening} from "../app/entrance-evidence.ts";
import {diagnoseRouting,prepareRouting} from "../app/routing.ts";

const at=new Date("2026-11-30T04:00:00Z");
const facility=phase8Facilities[0];
const [first,second]=facility.entrances;
const points=(a,b)=>new Map(facility.entrances.map((e,i)=>[e.id,{...e,kind:"node",tags:{entrance:"yes",...[a,b][i]}}]));
const endpoint={placeId:facility.id,position:first.position,entranceId:first.id};
const resolve=(request,nodes)=>phase8Endpoint(request,nodes,new Set(),at,true);
test("a closed requested entrance leaves a separate facility approach as B evidence",()=>{
  const result=resolve(endpoint,points({opening_hours:"off"},{opening_hours:"24/7"}));
  assert.equal(result.trace.entranceAudit[0].status,"REPORTED_CLOSED");
  assert.deepEqual(result.nodes.map(n=>n.id),[second.id]);
  assert.equal(result.summary(null,second.id).status,"candidate_connection");
  assert.equal(result.summary(null,second.id).alternativeEntrance,true);
  assert.equal(result.trace.alternatives[0].interiorConfirmed,false);
});
test("wrong levels and conflicting entrance ID cannot create an attachment",()=>{
  const result=resolve(endpoint,points({wheelchair:"no"},{level:"1"}));
  assert.equal(result.blocked,true);
  assert.equal(result.trace.entranceAudit[0].status,"UNKNOWN");
  assert.deepEqual(result.trace.entranceAudit[0].codes,["VERIFIED_ACCESSIBILITY_BLOCK","ENTRANCE_STATUS_UNKNOWN"]);
  assert.equal(result.trace.alternatives.length,0);
  assert.equal(resolve({...endpoint,entranceId:second.id},points({},{})).trace.identityMismatch,true);
  assert.equal(resolve({position:[126.939,37.550]},points({},{})).nodes.length,0);
});
test("overnight reported hours belong to the opening weekday in Seoul",()=>{
  assert.equal(entranceOpening("Mo 22:00-02:00",new Date("2026-11-30T16:00:00Z")),"open");
  assert.equal(entranceOpening("Mo 22:00-02:00",new Date("2026-12-01T16:00:00Z")),"closed");
  assert.equal(entranceOpening("PH off; Mo 22:00-02:00",at),"unknown");
});
test("graph traces stairs versus disconnection and searches multiple ends",()=>{
  const points=["a","b","c","d","e"].map((id,i)=>({id,kind:"node",position:[126.937+i/1000,37.55]}));
  const edge=(id,from,to,highway)=>({id,from,to,highway,distance:10,tags:{},wheelchair:null,access:"yes"});
  const graph={points,edges:[edge("ab","a","b","footway"),edge("bc","b","c","steps"),edge("de","d","e","footway")]};
  const options={wheelchair:true,personalized:true};
  const result=diagnoseRouting(graph,["a"],["c"],options);
  assert.equal(result.firstUnreachableStage,"steps");
  assert.deepEqual(result.stages.find(s=>s.stage==="steps").exampleExcludedEdgeIds,["bc"]);
  assert.equal(diagnoseRouting(graph,["a"],["e"],options).firstUnreachableStage,"topology");
  assert.deepEqual(prepareRouting(graph,options).route(["a","d"],["c","e"]).nodes,["d","e"]);
});