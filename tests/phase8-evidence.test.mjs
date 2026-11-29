import assert from "node:assert/strict";
import test from "node:test";
import {contextualUncertainty,meterValue} from "../app/accessibility-evidence.ts";
import {requestExternal} from "../app/external-providers.ts";
import {assessLastMeter,entranceOpening,rankEntrances} from "../app/entrance-evidence.ts";
const osm={sourceId:"osm:1",sourceType:"osm",evidenceLevel:"documented",verificationMethod:"shared_id"};
const field={sourceId:"survey:1",sourceType:"field",evidenceLevel:"measured",verificationMethod:"measurement"};
const fact=(attribute,value,unit,source=osm)=>({attribute,value,unit,source});
test("uncertainty depends on applicable facts and conflicting observations remain unresolved",()=>{
  const ordinary=contextualUncertainty("ordinary",[fact("surface","paved")]);
  assert.equal(ordinary.missing.includes("kerb"),false);
  assert.equal(contextualUncertainty("crossing",[]).score,1);
  assert.equal(contextualUncertainty("crossing",[fact("kerb",50,"mm"),fact("kerb",5,"cm",field)]).conflicts.length,0);
  assert.deepEqual(contextualUncertainty("crossing",[fact("kerb",50,"mm"),fact("kerb",8,"cm",field)]).conflicts,["kerb"]);
  assert.equal(meterValue("50 mm"),.05);
  assert.equal(meterValue("-1cm"),null);
  assert.equal(contextualUncertainty("entrance",[]).status,"unknown");
  assert.throws(()=>contextualUncertainty("entrance",[],{slope:-1}));
});
const place={placeId:"site",placeName:"Site",placeCategory:"public",representativePoint:[126.94,37.56],source:osm};
const entry=(id,level="0")=>({entranceId:id,placeId:"site",entrancePoint:[126.9401,37.56],
  entranceType:"entrance",level,pedestrianAccess:"unknown",wheelchairAccessibility:"unknown",source:osm});
const connector=(e,nodeLevel="0")=>({entranceId:e.entranceId,connectedGraphNodeId:e.entranceId,
  graphPoint:e.entrancePoint,graphLevel:nodeLevel,connectionEvidence:osm,connectionStatus:"verified_osm_topology"});
test("last meter requires graph identity and compatible height; representative points never qualify",()=>{
  const point=entry("2");
  assert.equal(assessLastMeter(place,undefined,undefined,place.representativePoint).status,"unknown");
  assert.equal(assessLastMeter(place,point,undefined,point.entrancePoint).status,"candidate_connection");
  assert.equal(assessLastMeter(place,point,connector(point,"-1"),point.entrancePoint).status,"disconnected");
  assert.equal(assessLastMeter(place,point,connector(point),point.entrancePoint).status,"verified_osm_topology");
  assert.equal(assessLastMeter(place,point,connector(point),place.representativePoint).status,"candidate_connection");
});
test("known closed entrances excluded and another explicit entrance can be selected",()=>{
  const time=new Date("2026-11-30T01:00:00Z");
  assert.equal(entranceOpening("Mo-Fr 09:00-17:00",time),"open");
  assert.equal(entranceOpening("Mo-Fr 18:00-22:00",time),"closed");
  assert.equal(entranceOpening("on demand",time),"unknown");
  const a={...entry("2"),openingHours:"off"},b={...entry("3"),openingHours:"24/7"};
  assert.deepEqual(rankEntrances(place,[a,b],[connector(a),connector(b)],time).map(r=>r.entrance.entranceId),["3"]);
});
test("upstream 429 triggers bounded cooldown and deduplicates further calls",async()=>{
  let calls=0;
  const fetchImpl=async()=>{calls++;return new Response(null,{status:429,headers:{"retry-after":"30"}});};
  const opts={orsApiKey:"test-only",fetchImpl,timeoutMs:1000};
  const a=[126.9368064,37.5604517],b=[126.9370061,37.5555878];
  const first=await requestExternal("ors","walk",a,b,opts),second=await requestExternal("ors","wheelchair",a,b,opts);
  assert.equal(first.status,"rate_limited");assert.equal(first.retryAfterMs,30000);
  assert.equal(second.attempted,false);assert.equal(second.status,"rate_limited");assert.equal(calls,1);
});
