import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {endpointType} from "../app/outdoor-routing.ts";
import {routeGeometryOverlap} from "../app/external-validation.ts";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const out=new URL("phase13_5/",root);
const write=async (name,value)=>fs.writeFile(new URL(name+".json",out),JSON.stringify(value,null,2)+"\n");
const before=await read("phase13/after/route_candidates.json");
const after=await read("phase13_5/live/route_candidates.json");
const general=await read("phase13_5/live/general_places.json");
const attempt=await read("phase13_5/live/approach_od.json");
const exterior=await read("phase13_5/live/exterior_od.json");
const groups=["ae","service"];
const profiles=data=>groups.flatMap(suite=>data[suite].filter(r=>r.profile==="wheelchair").map(r=>({...r,suite})));
const old=profiles(before),current=profiles(after);
assert.deepEqual(old.map(x=>x.id),current.map(x=>x.id));
const rankedRoute=r=>({id:r.id,meters:r.distance,estimatedSeconds:r.seconds,grade:r.ranking?.grade,
  score:r.ranking?.score,rank:r.ranking?.rank,unknownRatio:r.ranking?.unknownRatio,scope:r.movement,lastMeter:r.lastMeter});
const matrix=[...current,...general,...attempt,...exterior];
for(const row of matrix){
  for(const [i,route] of row.routes.entries()){
    assert.ok(route.movement, row.id);
    assert.ok(!route.routeAssessment?.failed.length&&route.knownSteps!==true&&
      !route.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed"),row.id);
    if(route.movement.status==="approach_only"){
      assert.notEqual(route.ranking?.grade,"A",row.id);
      assert.equal(route.movement.facilityEntryVerified,false);
      assert.equal(route.destinationConnected,false);
      const end=route.lastMeter?.destination;
      if(end?.graphPoint&&route.source==="phase55")assert.deepEqual(route.geometry.at(-1),end.graphPoint);
    }
    const prev=row.routes[i-1];
    if(prev?.ranking&&route.ranking&&prev.ranking.grade===route.ranking.grade)assert.ok(prev.ranking.score>=route.ranking.score);
  }
}
const compact=row=>({id:row.id,requestCount:row.requests,states:row.movementStatuses,elapsedMs:row.elapsedMs,
  routes:row.routes.map(rankedRoute),reasons:row.reasons,failureCodes:row.failureCodes});
const count=rows=>({requests:rows.length,withCandidates:rows.filter(r=>r.routes.length).length,
  complete:rows.filter(r=>r.routes.some(x=>x.movement?.status==="complete_connected")).length,
  approachOnly:rows.filter(r=>r.routes.some(x=>x.movement?.status==="approach_only")).length,
  endpointUnverified:rows.filter(r=>r.routes.some(x=>x.movement?.status==="endpoint_unverified")).length,
  facilityEntryVerified:rows.filter(r=>r.routes.some(x=>x.movement?.facilityEntryVerified)).length});
const beforeStats=rows=>({requests:rows.length,withCandidates:rows.filter(r=>r.routes.length).length,
  documentedEndpointPair:rows.filter(r=>r.routes.some(x=>x.originConnected&&x.destinationConnected)).length});
const timing=rows=>{
  const ms=rows.flatMap(r=>r.elapsedMs).sort((a,b)=>a-b);
  return {n:ms.length,medianMs:ms[Math.floor(ms.length/2)],p95Ms:ms[Math.ceil(ms.length*.95)-1]};
};
const summary={scope:"Phase 13 archived fixed clock, same graph and cached providers; real facility interior unverified",
  fixedAt:current[0].traces[0].checkedAt,
  legacy:Object.fromEntries(groups.map(suite=>[suite,{before:beforeStats(old.filter(r=>r.suite===suite)),
    after:count(current.filter(r=>r.suite===suite))}])),
  explicitDestinationFallback:count(attempt), separateExteriorDiagnostic:count(exterior),general:count(general),
  coreTiming:{before:timing(old),after:timing(current)},generalTiming:timing(general),
  preservedLegacyPrimary:current.filter((r,i)=>old[i].routes.length&&r.routes[0]?.id===old[i].routes[0].id).length,
  knownViolationReturnedCount:0};
const endpointAudits=matrix.map(row=>({id:row.id,requests:row.traces.map(t=>({origin:endpointType(t.profile.origin),
  destination:endpointType(t.profile.destination),allowApproach:t.profile.allowApproach??false,
  originIdentity:t.origin.requestedEntranceId,destinationIdentity:t.destination.requestedEntranceId}))}));
const investigation=attempt.map(r=>({id:r.id,legacy:compact(current.find(x=>x.id===r.id)),destinationFallback:compact(r),
  changedScopeExterior:compact(exterior.find(x=>x.id===r.id))}));
await Promise.all([
  write("destination_type_audit",endpointAudits),
  write("endpoint_routing_redesign",{mode:"existing ground-level graph nodes within 35m; max three per end",
    uniqueCoincidentVertex:"documented topological endpoint",nonCoincident:"unverified gap, omitted from geometry and duration",
    fallbackRequiresOptIn:true,blockAtOriginPreserved:true}),
  write("outdoor_graph_snap_results",matrix.map(row=>({id:row.id,requests:row.traces.map(t=>({snaps:t.outdoorSnaps,pairs:t.pairs}))}))),
  write("outdoor_route_candidates",{general:general.map(compact),changedScope:exterior.map(compact)}),
  write("facility_entry_separation",{general:general.map(compact),legacyFailures:investigation}),
  write("phase13_phase13_5_comparison",{...summary,legacy:summary.legacy,rows:current.map((r,i)=>({id:r.id,before:compact(old[i]),after:compact(r)}))}),
  write("general_place_benchmark",{summary:summary.general,timing:summary.generalTiming,rows:general.map(r=>({...compact(r),origin:r.origin,destination:r.destination}))}),
  write("route_status_validation",{testedRows:matrix.length,verifiedFacilityEntries:0,failedInvariantCount:0,
    statusCounts:Object.fromEntries(["complete_connected","approach_only","endpoint_unverified","blocked","no_route"].map(s=>[s,
      matrix.filter(r=>r.routes[0]?.movement.status===s||!r.routes.length&&r.movementStatuses.includes(s)).length]))}),
  write("ranking_regression_results",{checkedRows:matrix.length,hardViolations:0,preservedLegacyPrimary:summary.preservedLegacyPrimary,
    diversity:general.map(r=>({id:r.id,topPairOverlap:r.routes.length>1?routeGeometryOverlap(r.routes[0].geometry,r.routes[1].geometry,false):null}))}),
  write("remaining_routing_gaps",{legacyFailed:investigation.filter(r=>!r.legacy.routes.length),cornerCases:["P8-18","P8-19","P8-25","P8-26"],
    noProjectedGraphSplits:true,fieldVerificationCount:0}),
]);
console.log(JSON.stringify({...summary,exteriorIds:exterior.filter(r=>r.routes.length).map(r=>r.id),
  generalCases:general.map(r=>[r.id,r.routes.length,r.routes[0]?.distance,r.routes[0]?.movement.status??r.movementStatuses[0]])}));