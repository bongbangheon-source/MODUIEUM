import assert from "node:assert/strict";
import {test} from "node:test";
import {parseSearchCenter,sortPlaceMatches} from "../app/place-search-quality.ts";
import {createTravel,updateConditions,sessionPreferences,recoverSessionPreferences,profileConditions} from "../app/travel-state.ts";
const place=(id,name,address,position,category="카페")=>({id,name,address,position,category,source:"test"});
test("exact address sorts first and duplicate records do not merge separate addresses",()=>{
  const a=place("a","카페","연세로 50",[126.936,37.555]);
  const duplicate={...a,id:"provider"};
  const b=place("b","카페","연세로 51",[126.93601,37.555]);
  const c=place("c","식당","연세로 50",[126.936,37.555],"식당");
  assert.deepEqual(sortPlaceMatches([b,a,duplicate,c],"연세로 50","카페",null).map(p=>p.id),["a","b"]);
});
test("map center rejects invalid queries and filters real results by radius",()=>{
  assert.equal(parseSearchCenter(new URLSearchParams("lng=200&lat=37.55")),null);
  assert.equal(parseSearchCenter(new URLSearchParams("lng=&lat=37.55")),null);
  const center=parseSearchCenter(new URLSearchParams("lng=126.936&lat=37.555"));
  assert.deepEqual(center,[126.936,37.555]);
  const places=[place("near","가","주소 1",center),place("far","나","주소 2",[126.978,37.586])];
  assert.deepEqual(sortPlaceMatches(places,"","카페",center).map(p=>p.id),["near"]);
});
test("session stores only validated mobility preferences and keeps user conditions",()=>{
  const s=updateConditions(createTravel(),{wheelchair:true,maxSlope:5,wheelchairMode:"uncertainty_minimized",origin:"민감한 위치"});
  const saved=JSON.stringify(sessionPreferences(s));
  assert.ok(!saved.includes("민감한 위치"));
  const restored=recoverSessionPreferences(saved);
  assert.equal(restored.conditions.maxSlope,5);
  assert.equal(restored.conditions.origin,null);
  assert.equal(profileConditions(restored,"accompanied").wheelchair,true);
  assert.equal(recoverSessionPreferences('{"profile":"solo","conditions":{"maxSlope":-1}}').conditions.maxSlope,null);
});