import assert from "node:assert/strict";
import { test } from "node:test";
import { searchAccessibilityCloud } from "../app/accessibility-cloud.ts";

const query = {center:[126.9409,37.5563],radiusMeters:800,limit:25,skip:0};
const token = "test_token_never_logged";
const feature = (properties, geometry = {type:"Point",coordinates:[126.9409,37.5563]}) => ({
  type:"Feature", geometry, properties,
});
const place = {
  _id:"test-place-id", originalId:"node/123", sourceId:"known-source", name:{ko:"장소 1"},
  address:{street:"백범로",houseNumber:"35"}, category:"university",
  accessibility:{partiallyAccessibleWith:{wheelchair:true},entrances:[
    {geometry:{type:"Point",coordinates:[126.9410,37.5564]},properties:{isMainEntrance:true,hasFixedRamp:true}},
  ]},
};
const response = (features) => Response.json({
  type:"FeatureCollection", featureCount:features.length, totalFeatureCount:null, features, related:{
    licenses:{license:{name:"ODbL v1.0",consideredAs:"CCSA",websiteURL:"https://opendatacommons.org/licenses/odbl/1-0/"}},
    sources:{"known-source":{_id:"known-source",name:"Wheelmap OSM Mirror",licenseId:"license",isDraft:false,isFreelyAccessible:true,lastImportId:"import-5"}},
  },
});

test("uses the documented origin, JSON Accept, scoped query, and explicit source relations", async () => {
  let calls=0;
  const result=await searchAccessibilityCloud(query,{token,fetchImpl:async (url,init)=>{
    calls++;
    assert.equal(url.origin,"https://accessibility-cloud-v2.freetls.fastly.net");
    assert.equal(url.pathname,"/place-infos.json");
    assert.equal(url.searchParams.get("appToken")===token,true);
    assert.equal(url.searchParams.get("longitude"),"126.9409");
    assert.equal(url.searchParams.get("latitude"),"37.5563");
    assert.equal(url.searchParams.get("accuracy"),"800");
    assert.equal(url.searchParams.get("limit"),"25");
    assert.equal(url.searchParams.get("skip"),null);
    assert.equal(url.searchParams.get("includePlacesWithoutAccessibility"),"1");
    assert.equal(url.searchParams.get("includeRelated"),"source,source.license");
    assert.equal(init.headers.Accept,"application/json");
    assert.equal(init.redirect,"error");
    return response([feature(place),feature({_id:"missing-data",name:"unknown"})]);
  }});
  assert.equal(result.status,"ok");
  assert.equal(calls,1);
  assert.equal(result.wheelchairCount,1);
  assert.equal(result.entrancePlaceCount,1);
  assert.equal(result.places[0].wheelchair,"partially_accessible");
  assert.equal(result.places[0].position[0],126.9409);
  assert.equal(result.places[0].entrances[0].position[0],126.9410);
  assert.equal(result.places[0].entrances[0].fixedRamp,true);
  assert.equal(result.places[0].publicDisplayAllowed,true);
  assert.equal(result.places[0].sourceUpdatedAt,null);
  assert.equal(result.places[1].publicDisplayAllowed,false);
  assert.equal(result.places[1].wheelchair,"unknown");
  assert.ok(!JSON.stringify(result).includes(token));
});

test("keeps conflicts, missing coordinates and empty result distinct", async () => {
  const mismatch=feature({...place,accessibility:{wheelchairAccessibilityGrade:"not",accessibleWith:{wheelchair:true}}},null);
  const result=await searchAccessibilityCloud(query,{token,fetchImpl:async()=>response([mismatch])});
  assert.equal(result.places[0].position,null);
  assert.equal(result.places[0].wheelchair,"unknown");
  assert.equal(result.places[0].wheelchairConflict,true);
  const empty=await searchAccessibilityCloud(query,{token,fetchImpl:async()=>response([])});
  assert.equal(empty.status,"empty");
  assert.equal(empty.returnedCount,0);
});

test("handles missing token, 400, auth, 5xx, JSON, deadline and network errors",async()=>{
  const none=await searchAccessibilityCloud(query,{token:"",fetchImpl:()=>assert.fail("must not fetch")});
  assert.equal(none.status,"missing_token");
  assert.equal(none.attempted,false);
  for(const [httpStatus,status] of [[400,"bad_request"],[422,"bad_request"],[401,"auth_error"],[403,"auth_error"],[503,"server_error"]]){
    const result=await searchAccessibilityCloud(query,{token,fetchImpl:async()=>new Response("",{status:httpStatus})});
    assert.equal(result.status,status);
    assert.equal(result.httpStatus,httpStatus);
  }
  const invalid=await searchAccessibilityCloud(query,{token,fetchImpl:async()=>new Response("{}")});
  assert.equal(invalid.status,"invalid_response");
  const network=await searchAccessibilityCloud(query,{token,fetchImpl:async()=>{throw new Error(token);}});
  assert.equal(network.status,"network_error");
  assert.ok(!JSON.stringify(network).includes(token));
  const timeout=await searchAccessibilityCloud(query,{token,timeoutMs:20,fetchImpl:()=>new Promise(()=>{})});
  assert.equal(timeout.status,"timeout");
});

test("429 Retry-After prevents outbound requests until the cooldown expires",async()=>{
  let calls=0;
  const fetchImpl=async()=>{calls++;return new Response("",{status:429,headers:{"Retry-After":"120"}});};
  const first=await searchAccessibilityCloud(query,{token,fetchImpl});
  assert.equal(first.status,"rate_limited");
  assert.equal(first.retryAfterSeconds,120);
  const again=await searchAccessibilityCloud({...query,limit:2},{token,fetchImpl});
  assert.equal(again.status,"rate_limited");
  assert.equal(again.attempted,false);
  assert.equal(calls,1);
});

test("deduplicates and caches successful requests and isolates separate tokens",async()=>{
  let calls=0, release;
  const fetchImpl=()=>{calls++;return new Promise(resolve=>{release=()=>resolve(response([feature(place)]));});};
  const first=searchAccessibilityCloud(query,{token,fetchImpl});
  const second=searchAccessibilityCloud(query,{token,fetchImpl});
  release();
  assert.equal((await first).attempted,true);
  assert.equal((await second).attempted,false);
  assert.equal(calls,1);
  const cached=await searchAccessibilityCloud(query,{token,fetchImpl});
  assert.equal(cached.cacheHit,true);
  assert.equal(cached.attempted,false);
  const separate=searchAccessibilityCloud(query,{token:"other-token",fetchImpl});
  release();
  assert.equal((await separate).attempted,true);
  assert.equal(calls,2);
});

test("bounds page requests and does not retain results from an unclassified source", async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    assert.equal(url.searchParams.get("skip"), "10");
    assert.equal(url.searchParams.get("limit"), "50");
    assert.equal(url.searchParams.get("accuracy"), "1500");
    return response([feature({...place, sourceId: "unclassified-source"})]);
  };
  const paged = {...query, skip: 10, limit: 1100, radiusMeters: 20000};
  const first = await searchAccessibilityCloud(paged, {token,fetchImpl});
  assert.equal(first.places[0].publicDisplayAllowed, false);
  const repeated = await searchAccessibilityCloud(paged, {token,fetchImpl});
  assert.equal(repeated.cacheHit, false);
  assert.equal(calls, 2);
});
