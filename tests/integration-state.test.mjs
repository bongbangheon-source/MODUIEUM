import assert from "node:assert/strict";
import test from "node:test";
import { createTravel, changePoint, applyExtracted, switchProfile, updateConditions, profileConditions, routeSources } from "../app/travel-state.ts";

test("map choices persist and appear in routing state when the AI only extracts constraints",()=>{
 let state=changePoint(createTravel(),"start","a");
 state=changePoint(state,"end","b");
 const before=state.conditions;
 state=applyExtracted(state,before,{...before,avoidSteps:true});
 assert.deepEqual(state.points,{start:"a",end:"b"});
 assert.equal(state.conditions.avoidSteps,true);
});
test("map selection supersedes named AI endpoints and remains authoritative for unchanged extraction",()=>{
 let state=createTravel();
 const before=state.conditions;
 state=applyExtracted(state,before,{...before,destination:"A building"});
 const stale=state.conditions;
 state=changePoint(state,"end","node-2");
 state=applyExtracted(state,stale,{...stale,wheelchair:true});
 assert.equal(state.conditions.destination,null);
 assert.equal(state.points.end,"node-2");
 assert.equal(state.conditions.wheelchair,true);
});
test("companion selection starts with the same constraints, then allows separate explicit edits",()=>{
 let state=updateConditions(createTravel(),{avoidSteps:true,maxDistance:200});
 state=switchProfile(state,"accompanied");
 assert.equal(state.conditions.avoidSteps,true);
 state=updateConditions(state,{maxDistance:300});
 assert.equal(profileConditions(state,"solo").maxDistance,200);
 assert.equal(profileConditions(state,"accompanied").maxDistance,300);
 assert.equal(switchProfile(state,"solo").conditions.maxDistance,200);
});
test("group route records by provenance and verification without losing unknowns",()=>{
 const segments=[{source:"OSM",status:"verified"},{source:"OSM",status:"unverified"},{source:"survey",status:"verified"}];
 assert.deepEqual(routeSources(segments),[{source:"OSM",verified:1,unverified:1},{source:"survey",verified:1,unverified:0}]);
});
