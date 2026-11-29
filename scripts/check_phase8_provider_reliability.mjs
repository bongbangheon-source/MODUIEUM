import assert from "node:assert/strict";
import fs from "node:fs";
import {requestExternal} from "../app/external-providers.ts";

const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const saved=JSON.parse(fs.readFileSync(new URL("phase7/live/provider_calls.json",root),"utf8"));
const calls=saved.filter(r=>r.attempted);
const origin=saved[0].origin,destination=saved[0].destination;
const fixture={code:"Ok",routes:[{distance:800,duration:600,geometry:{type:"LineString",coordinates:[origin,destination]},legs:[]}]};
const ors=(p,fetchImpl,timeoutMs=40)=>requestExternal("ors",p,origin,destination,
  {fetchImpl,timeoutMs,orsApiKey:"fixture-only"});
let outgoing=0;
const throttled=async()=>{outgoing++;return new Response(null,{status:429,headers:{"Retry-After":"30"}});};
const rate=await ors("walk",throttled),cooldown=await ors("wheelchair",throttled);
const auth=await ors("walk",async()=>new Response(null,{status:401}));
const timeout=await ors("walk",()=>new Promise(()=>{}),25);
const fallback=await requestExternal("valhalla","walk",origin,destination,{
  valhallaBaseUrl:"https://fixture.invalid",fetchImpl:async()=>new Response(JSON.stringify(fixture),{status:200})});
assert.deepEqual([rate.status,cooldown.status,cooldown.attempted,outgoing],["rate_limited","rate_limited",false,1]);
assert.deepEqual([auth.status,timeout.status,fallback.status],["auth_error","timeout","ok"]);
const results={source:"phase7/live/provider_calls.json",liveReplay:{calls:calls.length,
  successful:calls.filter(call=>call.status==="ok").length,geometry:calls.flatMap(call=>call.routes).length,
  phase8LiveCalls:0},mock:{rateLimit:rate.status,cooldownApplied:!cooldown.attempted,cooldownMs:rate.retryAfterMs,
    upstream429Calls:outgoing,auth:auth.status,timeout:timeout.status,otherProvider:fallback.status},
  policy:{publicDemoMaximumConcurrent:1,publicDemoMinimumIntervalMs:1100,successCacheMs:30000,
    defaultTimeoutMs:4500,rateLimitFallbackMs:30000,maxRetryAfterMs:120000,retriesDefault:0},
  analytics:{publicLoadTest:false,fieldEvidence:false},
  operations:[{approach:"self_hosted_valhalla",cost:"own tile build, compute and storage",
    freshness:"controlled extracts and update process",dependency:"operator responsible for availability"},
  {approach:"managed_provider",cost:"contract and quota dependent",freshness:"provider releases",
    dependency:"service limits and credential availability"},
  {approach:"local_plus_external",cost:"local data maintenance, capped external use",freshness:"separate OSM and provider vintages",
    dependency:"local candidate survives provider outages"}]};
fs.writeFileSync(new URL("phase8/provider_reliability_report.json",root),JSON.stringify(results,null,2)+"\n");
console.log(JSON.stringify(results.mock));
