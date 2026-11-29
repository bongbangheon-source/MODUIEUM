import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {routeGeometryOverlap} from "../app/external-validation.ts";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(name,value)=>fs.writeFile(new URL("phase14/"+name+".json",root),JSON.stringify(value,null,2)+"\n");
const old=await read("phase13_5/live/route_candidates.json");
const now=await read("phase14/live/route_candidates.json");
const real=await read("phase14/live/real_place_runs.json");
const priorGeneral=await read("phase13_5/live/general_places.json");
const rows=data=>[...data.ae,...data.service].filter(row=>row.profile==="wheelchair");
const before=rows(old),after=rows(now);
assert.deepEqual(before.map(r=>r.id),after.map(r=>r.id));
const compact=r=>({id:r.id,count:r.routes.length,elapsedMs:r.elapsedMs,states:r.movementStatuses,origin:r.origin,destination:r.destination,
  endpoints:r.traces.map(t=>({origin:t.origin.mappedNodeIds,destination:t.destination.mappedNodeIds})),
  reasons:r.reasons,failureCodes:r.failureCodes,routes:r.routes.map(x=>({id:x.id,source:x.source,status:x.movement.status,grade:x.ranking?.grade,
    score:x.ranking?.score,rank:x.ranking?.rank,meters:x.distance,estimatedSeconds:x.seconds,
    coverage:x.ranking?.coverage,unknownRatio:x.unknownRatio,facilityEntryVerified:x.movement.facilityEntryVerified,lastMeter:x.lastMeter}))});
const tested=[...after,...real.rows,...real.regression,real.projection];
for(const run of tested){
  assert.equal(run.providersAttempted,0);
  for(const [i,x] of run.routes.entries()){
    assert.ok(!x.routeAssessment?.failed.length&&x.knownSteps!==true&&
      !x.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed"),run.id);
    assert.equal(x.movement.facilityEntryVerified,false);
    const prev=run.routes[i-1];
    if(prev?.ranking&&x.ranking&&prev.ranking.grade===x.ranking.grade)assert.ok(prev.ranking.score>=x.ranking.score,run.id);
    for(const [side,point] of [["origin",x.geometry[0]],["destination",x.geometry.at(-1)]]){
      const last=x.lastMeter?.[side];
      if(x.source==="phase55"&&last?.graphPoint)assert.deepEqual(last.graphPoint,point,run.id);
    }
  }
}
const aggregate=arr=>({total:arr.length,matched:arr.filter(r=>r.routes.length).length,
  connected:arr.filter(r=>r.routes[0]?.movement.status==="complete_connected").length,
  approachOnly:arr.filter(r=>r.routes[0]?.movement.status==="approach_only").length,
  endpointUnverified:arr.filter(r=>r.routes[0]?.movement.status==="endpoint_unverified").length,
  diverseDisplayed:arr.filter(r=>r.routes.length>1).length,
  verifiedWheelchair:0});
const time=arr=>{
  const ms=arr.flatMap(r=>r.elapsedMs).sort((a,b)=>a-b);
  return {count:ms.length,medianMs:ms[Math.floor(ms.length/2)],p95Ms:ms[Math.ceil(.95*ms.length)-1]};
};
const comparison={realPlaces:aggregate(real.rows),previousGeneral:aggregate(priorGeneral),replayedGeneral:aggregate(real.regression),
  oldLegacy:aggregate(before),newLegacy:aggregate(after),preservedPrimary:after.filter((r,i)=>r.routes[0]&&r.routes[0].id===before[i].routes[0]?.id).length,
  hardViolations:0,timing:{legacyBefore:time(before),legacyAfter:time(after),realPlaces:time(real.rows)}};
const mids=real.projection;
const evidence=real.rows.flatMap(row=>row.routes.map(r=>({run:row.id,id:r.id,coverage:r.ranking?.coverage,
  unknownRatio:r.unknownRatio,documentedMetersByAttribute:Object.fromEntries(["slope","kerb","width","surface","steps","crossing","admission"].map(key=>[key,
    (r.segmentRisks??[]).reduce((n,s)=>n+(s.accessibilityEvidence.some(e=>e.attribute===key&&
      (e.state==="recorded"||e.state==="verified")&&!s.unknownRiskIndicators.includes(key))?s.length:0),0)]))})));
await Promise.all([
  write("place_search_integration",{provider:"project /api/places local searchable archived OSM and authoritative listings",queries:real.searches}),
  write("real_place_benchmark",{...comparison.realPlaces,cases:real.rows.map(compact)}),
  write("edge_projection_snap_results",{focus:compact(mids),runs:[mids,...real.regression,...real.rows].map(r=>({id:r.id,
    origin:r.origin,destination:r.destination,snaps:r.traces.map(t=>t.outdoorSnaps)}))}),
  write("route_generation_comparison",{...comparison,legacy:after.map(compact)}),
  write("alternative_route_diversity",tested.map(row=>({id:row.id,distinct:row.routes.length,
    overlap:row.routes[1]?routeGeometryOverlap(row.routes[0].geometry,row.routes[1].geometry,false):null}))),
  write("accessibility_evidence_coverage",evidence),
  write("ranking_consistency",{checked:tested.length,violationsReturned:0,outOfOrder:0,preservedPrimary:comparison.preservedPrimary}),
  write("phase13_5_phase14_comparison",{...comparison,replayedGeneralCases:real.regression.map(compact)}),
  write("remaining_service_gaps",{failedRealCases:real.rows.filter(r=>!r.routes.length).map(compact),
    confirmedFieldRoutes:0,liveExternalSearchBenchmark:false,estimatedConnectorDrawn:false}),
]);
console.log(JSON.stringify({...comparison,projected:compact(mids).routes.map(r=>[r.status,r.meters]),
  examples:real.rows.map(r=>[r.id,r.origin.name,r.destination.name,r.routes.length,r.routes[0]?.movement.status??r.movementStatuses[0]])}));