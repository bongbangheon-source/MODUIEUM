import fs from "node:fs/promises";
import assert from "node:assert/strict";
const root=new URL("../data/phase1/sinchon-expansion/phase13/",import.meta.url);
const read=async p=>JSON.parse(await fs.readFile(new URL(p,root),"utf8"));
const write=(name,data)=>fs.writeFile(new URL(name+".json",root),JSON.stringify(data,null,2)+"\n");
const before=await read("before/route_candidates.json");
const after=await read("after/route_candidates.json");
const facilityProbes=await read("after/facility_probes.json");
const phase12=await read("../phase12/remaining_accessibility_gaps.json");
const focal=new Set(["P8-18","P8-19","P8-25","P8-26"]);
const routeSummary=r=>({id:r.id,grade:r.ranking?.grade,rank:r.ranking?.rank,score:r.ranking?.score,
  distance:r.distance,unknownDistanceRatio:r.ranking?.unknownRatio,lastMeter:r.lastMeter});
const rows=[];
for(const suite of ["ae","service"]){
  for(const row of after[suite].filter(r=>r.profile==="wheelchair")){
    const previous=before[suite].find(r=>r.id===row.id&&r.profile===row.profile);
    assert.equal(previous.requests,row.requests);
    assert.ok(row.traces.every(Boolean));
    assert.ok(row.routes.every((r,i)=>!i||row.routes[i-1].ranking.grade!==r.ranking.grade||
      row.routes[i-1].ranking.score>=r.ranking.score));
    assert.ok(!row.routes.some(r=>r.knownSteps===true||r.routeAssessment?.failed.length||
      r.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed")));
    const failures=[...new Set(row.failureCodes.flat())];
    rows.push({suite,id:row.id,requestCount:row.requests,failures,reasons:row.reasons,traces:row.traces,
      before:previous.routes.map(routeSummary),after:row.routes.map(routeSummary),
      beforeElapsedMs:previous.elapsedMs,afterElapsedMs:row.elapsedMs,providerRejected:row.providerRejected});
  }
}
const statuses=trace=>[trace.origin,trace.destination].flatMap(e=>e.entranceAudit);
const losses=rows.filter(r=>!r.after.length);
const known=losses.filter(r=>r.traces.every(t=>t.origin.blocked||t.destination.blocked));
const archives=Object.fromEntries(phase12.unresolvedOd.map(row=>[row.id,row.failures]));
const graphResults=rows.filter(r=>focal.has(r.id)).map(row=>({id:row.id,failures:row.failures,
  checks:row.traces.map(t=>({origin:t.origin.mappedNodeIds,destination:t.destination.mappedNodeIds,pairs:t.pairs,graph:t.graph}))}));
const traces=rows.flatMap(r=>r.traces);
const summaries=Object.fromEntries(["ae","service"].map(suite=>{
  const group=rows.filter(r=>r.suite===suite);
  return [suite,{requests:group.length,before:group.filter(r=>r.before.length).length,after:group.filter(r=>r.after.length).length,
    gradeA:group.filter(r=>r.after[0]?.grade==="A").length,gradeB:group.filter(r=>r.after[0]?.grade==="B").length,
    preservedPrimary:group.filter(r=>r.before.length&&r.before[0].id===r.after[0]?.id).length,
    totalPreviouslyValid:group.filter(r=>r.before.length).length,
    multipleAdmittedEndpoints:group.filter(r=>r.traces.some(t=>t.origin.mappedNodeIds.length>1||t.destination.mappedNodeIds.length>1)).length,
    originSnapPass:group.filter(r=>r.traces.some(t=>t.origin.mappedNodeIds.length)).length,
    destinationSnapPass:group.filter(r=>r.traces.some(t=>t.destination.mappedNodeIds.length)).length}];
}));
const percentiles=values=>{
  const sorted=values.sort((a,b)=>a-b);
  return {n:sorted.length,median:sorted[Math.floor(sorted.length/2)],p95:sorted[Math.ceil(sorted.length*.95)-1]};
};
const timing={before:percentiles(rows.flatMap(r=>r.beforeElapsedMs)),after:percentiles(rows.flatMap(r=>r.afterElapsedMs))};
const summary={scope:"fixed KST time, same archived OSM graph and provider files, live official notices disabled in both baselines",
  fixedTime:traces[0].checkedAt,summary:summaries,timing,knownViolationsReturned:0,
  entranceBlockedODs:known.length,blockedOnlySchedule:known.filter(r=>!r.failures.includes("VERIFIED_ACCESSIBILITY_BLOCK")).length,
  blockedOnlyAccessibility:known.filter(r=>!r.failures.includes("REQUEST_RESTRICTION")).length,
  both:known.filter(r=>r.failures.includes("REQUEST_RESTRICTION")&&r.failures.includes("VERIFIED_ACCESSIBILITY_BLOCK")).length,
  clearedArchivedFailureIds:rows.filter(r=>archives[r.id]&&r.after.length).map(r=>r.id)};
await Promise.all([
  write("od_failure_trace",rows),
  write("entrance_status_audit",rows.map(r=>({id:r.id,requests:r.traces.map(t=>({endpoints:statuses(t),officialNotice:t.officialNotice}))}))),
  write("request_restriction_audit",known.map(r=>({id:r.id,failures:r.failures,requests:r.traces.map(t=>({profile:t.profile,
    originBlocked:t.origin.blocked,destinationBlocked:t.destination.blocked,records:statuses(t).filter(e=>e.codes.length)}))}))),
  write("graph_disconnection_analysis",graphResults),
  write("snap_candidate_analysis",rows.map(r=>({id:r.id,requests:r.traces.map(t=>({origin:t.origin,destination:t.destination}))}))),
  write("multi_endpoint_routing_results",{summaries,rows:rows.map(r=>({id:r.id,requests:r.traces.map(t=>({
    originCandidates:t.origin.mappedNodeIds,destinationCandidates:t.destination.mappedNodeIds,evaluatedPairs:t.pairs}))}))}),
  write("entrance_alternative_results",{odCandidates:rows.flatMap(r=>r.traces.flatMap(t=>[...t.origin.alternatives,...t.destination.alternatives])),
    selectedAlternatives:rows.flatMap(r=>r.after.filter(x=>x.lastMeter?.origin.alternativeEntrance||x.lastMeter?.destination.alternativeEntrance)),
    facilityProbes:facilityProbes.map(row=>({id:row.id,traces:row.traces,candidates:row.routes.map(routeSummary),reasons:row.reasons})),
    syntheticRegression:"tests/phase13-endpoints.test.mjs"}),
  write("route_generation_comparison",{...summary,ae:rows.filter(r=>r.suite==="ae").map(r=>({id:r.id,before:r.before,after:r.after}))}),
  write("phase12_phase13_comparison",{...summary,archivedFailures:archives,currentFailures:losses.map(r=>({id:r.id,codes:r.failures}))}),
  write("ranking_regression_results",{cases:rows.length,withCandidates:rows.length-losses.length,orderedCases:rows.length,hardViolationsReturned:0}),
  write("remaining_route_failures",losses.map(r=>({id:r.id,failures:r.failures,reasons:r.reasons}))),
]);
console.log(JSON.stringify(summary));
