import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {rankedAnswer,rankingIntent} from "../app/ranked-route-chat.ts";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(name,value)=>fs.writeFile(new URL("phase16/"+name+".json",root),JSON.stringify(value,null,2)+"\n");
const before=await read("phase15/live/route_candidates.json"),after=await read("phase16/live/route_candidates.json");
const previous=await read("phase15/live/real_place_runs.json"),current=await read("phase16/live/service_runs.json");
const browser=await read("phase16/browser_trace.json").catch(()=>({verified:false,reason:"No captured browser trace"}));
const pick=data=>[...data.ae,...data.service].filter(r=>r.profile==="wheelchair");
const old=pick(before),now=pick(after);
const compact=row=>({id:row.id,origin:row.origin,destination:row.destination,elapsedMs:row.elapsedMs,
  status:row.routes[0]?.movement.status??row.movementStatuses?.[0]??"no_route",
  failures:row.failureCodes,reasons:row.reasons,conditions:row.traces?.[0]?.profile,
  candidates:row.routes.map(r=>({id:r.id,distance:r.distance,seconds:r.seconds,grade:r.ranking?.grade,score:r.ranking?.score,
    rank:r.ranking?.rank,movement:r.movement,lastMeter:r.lastMeter,unknownRatio:r.unknownRatio,evidence:r.ranking?.evidence}))});
const compare=(a,b)=>{
  assert.deepEqual(a.map(r=>r.id),b.map(r=>r.id));
  return a.map((r,i)=>({id:r.id,previous:compact(r),current:compact(b[i])}));
};
const legacy=compare(old,now),places=compare(previous.rows,current.places),general=compare(previous.regression,current.general);
const runs=[...now,...current.places,...current.general,...current.profiles,current.alternate];
for(const row of runs)for(const [i,r] of row.routes.entries()){
  assert.ok(!r.routeAssessment?.failed.length&&!r.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed"),row.id);
  if(row.traces?.[0]?.profile.wheelchair)assert.notEqual(r.knownSteps,true,row.id);
  assert.equal(r.movement.facilityEntryVerified,false,row.id);
  if(r.ranking&&i&&row.routes[i-1].ranking?.grade===r.ranking.grade)assert.ok(row.routes[i-1].ranking.score>=r.ranking.score);
}
const timing=values=>{
  const ms=[...values].sort((a,b)=>a-b);
  return {n:ms.length,medianMs:ms[Math.floor(ms.length/2)],p95Ms:ms[Math.ceil(ms.length*.95)-1]};
};
const statusCounts=list=>Object.fromEntries(["complete_connected","approach_only","endpoint_unverified","blocked","no_route"]
  .map(status=>[status,list.filter(r=>compact(r).status===status).length]));
const firstPreserved=legacy.filter(r=>r.previous.candidates.length&&r.previous.candidates[0].id===r.current.candidates[0]?.id).length;
const totals={legacy:{before:old.filter(r=>r.routes.length).length,after:now.filter(r=>r.routes.length).length,count:now.length},
  same21:{before:previous.rows.slice(0,21).filter(r=>r.routes.length).length,after:current.places.slice(0,21).filter(r=>r.routes.length).length,count:21},
  places:{before:previous.rows.filter(r=>r.routes.length).length,after:current.places.filter(r=>r.routes.length).length,count:current.places.length,
    states:statusCounts(current.places)},
  general:{before:previous.regression.filter(r=>r.routes.length).length,after:current.general.filter(r=>r.routes.length).length,count:current.general.length},
  firstPreserved,hardViolationsReturned:0,fieldVerifiedRoutes:0};
const bySearch=id=>current.searches.find(q=>q.id===id);
assert.equal(bySearch("invalid_center").httpStatus,400);
assert.equal(bySearch("fallback").places[0].id,bySearch("name").places[0].id);
assert.deepEqual(bySearch("fallback_empty").places,[]);
const curatedId=bySearch("name").places[0].id;
const selectedCase=current.places.find(row=>row.origin.id==="phase7:sinchon"&&row.destination.id===curatedId);
assert.ok(selectedCase);
const matchedChat=["왜 이 경로가 1순위야?","다른 길은 없어?","미확인 구간이 어디야?"].map(prompt=>{
  const answer=rankedAnswer(rankingIntent(prompt),selectedCase.routes,selectedCase.routes[0]);
  const route=selectedCase.routes.find(r=>r.id===answer.routeId);
  assert.ok(route&&answer.text.includes(route.distance.toFixed(1)+"m"),prompt);
  return {prompt,answer,routeId:route.id,meters:route.distance};
});
const original=current.general.find(row=>row.id==="wheelchair_blocked_entrance");
assert.ok(!original.routes.length&&original.failureCodes.flat().includes("VERIFIED_ACCESSIBILITY_BLOCK"));
assert.ok(current.alternate.routes.every(r=>r.movement.status==="approach_only"));
const profile=current.profiles.map(compact);
const solo=profile.find(x=>x.id==="solo"),companion=profile.find(x=>x.id==="companion_same_conditions");
const sameProfile=solo.candidates[0]?.id===companion.candidates[0]?.id;
const stages=runs.flatMap(row=>row.traces.flatMap(t=>t.timing?[t.timing]:[]));
const stageNames=[...new Set(stages.flatMap(Object.keys))];
const perf={legacyBefore:timing(old.flatMap(r=>r.elapsedMs)),legacyAfter:timing(now.flatMap(r=>r.elapsedMs)),
  placesBefore:timing(previous.rows.flatMap(r=>r.elapsedMs)),placesAfter:timing(current.places.flatMap(r=>r.elapsedMs)),
  search:timing(current.searches.map(q=>q.elapsedMs)),
  routingStages:Object.fromEntries(stageNames.map(name=>[name,timing(stages.flatMap(t=>t[name]===undefined?[]:[t[name]]))])),
  scope:"fixed time, local graph and stored providers, includes replay diagnostics; cached search UI is outside server benchmark"};
await Promise.all([
  write("place_search_quality",{source:"archived OSM and Seoul catalog; no live Kakao REST benchmark",probes:current.searches,
    positiveFinds:current.searches.filter(q=>q.places?.length).length}),
  write("place_selection_accuracy",{fixture:bySearch("name").places[0],sameSearchIdAsRouting:curatedId===selectedCase.destination.id,
    routeCase:compact(selectedCase),browser}),
  write("route_failure_explanations",{failedPlaces:current.places.filter(r=>!r.routes.length).map(compact),blockedEntrances:current.general.filter(r=>!r.routes.length).map(compact)}),
  write("route_fallback_validation",{original:compact(original),alternative:compact(current.alternate),
    countsAsOriginalSuccess:false,searchFallback:bySearch("fallback")}),
  write("personalization_consistency",{profiles:profile,identicalInputPreferredSame:sameProfile}),
  write("ai_conversation_state_tests",{browser,sessionTest:"tests/phase16-service.test.mjs",liveOpenAi:false}),
  write("ai_grounding_validation",{cases:matchedChat,checked:matchedChat.length,matched:matchedChat.length,liveOpenAi:false}),
  write("place_to_route_integration",{cases:current.places.map(compact),browser}),
  write("map_chat_synchronization",browser),
  write("accessibility_uncertainty_ui",{example:compact(selectedCase),browser,
    distanceBasis:"assessed polyline meters; not the whole provider distance when those differ"}),
  write("mobile_user_journey_tests",{browser,emulatedViewport:[390,840]}),
  write("api_error_recovery_tests",{invalidQuery:bySearch("invalid_center"),fallbackResults:bySearch("fallback"),
    fallbackNoMatches:bySearch("fallback_empty"),forcedUpstreamTimeoutTested:false,browser}),
  write("routing_performance_comparison",perf),
  write("phase15_phase16_regression",{totals,legacy,places,general}),
  write("remaining_service_gaps",{noRoute:current.places.filter(r=>!r.routes.length).map(compact),fieldVerified:0,liveOpenAi:false,
    liveKakaoPlaceApi:false,simulationsInRuntimeRouting:false,hasExistingRampEvidenceDisplay:true}),
]);
console.log(JSON.stringify({totals,search:current.searches.map(q=>[q.id,q.httpStatus,q.status,q.places?.length]),
  fallback:[original.routes.length,current.alternate.routes.length],perf,browser}));
