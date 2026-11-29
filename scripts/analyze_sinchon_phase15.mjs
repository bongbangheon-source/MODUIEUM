import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {routeGeometryOverlap} from "../app/external-validation.ts";
import {rankedAnswer,rankingIntent} from "../app/ranked-route-chat.ts";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async p=>JSON.parse(await fs.readFile(new URL(p,root),"utf8"));
const write=(file,data)=>fs.writeFile(new URL("phase15/"+file+".json",root),JSON.stringify(data,null,2)+"\n");
const current=await read("phase15/live/route_candidates.json"),actual=await read("phase15/live/real_place_runs.json");
const previous=await read("phase14/live/route_candidates.json"),last=await read("phase14/live/real_place_runs.json");
const browser=await read("phase15/browser_trace.json").catch(()=>({verified:false,reason:"No completed browser evidence"}));
const graph=await read("phase5_5/pedestrian_edges.geojson"),nodes=await read("phase5_5/pedestrian_nodes.geojson");
const raw=await read("sinchon_osm_expanded.json");
const ids=new Set(nodes.features.map(n=>String(n.id)));
const osm=new Map(raw.elements.filter(e=>e.type==="way").map(w=>[w.id,w.nodes??[]]));
const absentGraphEndpoints=graph.features.filter(e=>!ids.has(String(e.properties.from_node_id))||!ids.has(String(e.properties.to_node_id)));
const inconsistentEdges=graph.features.filter(({properties:p})=>{
  const sequence=osm.get(p.osm_way_id),a=sequence?.[p.segment_index],b=sequence?.[p.segment_index+1];
  return !((a===p.from_node_id&&b===p.to_node_id)||(b===p.from_node_id&&a===p.to_node_id));
});
const edgeIds=graph.features.map(e=>e.id);
const graphAudit={examinedArchivedNodes:nodes.features.length,examinedArchivedEdges:graph.features.length,
  distinctEdgeIds:new Set(edgeIds).size,missingEndpoints:absentGraphEndpoints.map(x=>x.id),inconsistentOriginalWayAdjacency:inconsistentEdges.map(x=>x.id),
  edgeBearingComponents:new Set(graph.features.map(e=>e.properties.component_id)).size,addedPhysicalNodes:0,addedPhysicalEdges:0,
  scope:"stored core adjacency and references; no proof of a physical join between different ways or across levels"};
const phaseRows=d=>[...d.ae,...d.service].filter(r=>r.profile==="wheelchair");
const old=phaseRows(previous),now=phaseRows(current);
assert.deepEqual(old.map(r=>r.id),now.map(r=>r.id));
assert.equal(actual.rows.length,50);
assert.equal(new Set(actual.rows.map(r=>r.origin.id+"|"+r.destination.id)).size,50);
const rawStatus=r=>r.routes[0]?.movement?.status??r.movementStatuses?.[0]??"no_route";
const compact=r=>({id:r.id,origin:r.origin,destination:r.destination,conditions:r.conditions,status:rawStatus(r),
  failures:r.failureCodes,elapsedMs:r.elapsedMs,count:r.routes.length,scope:r.traces.map(t=>({profile:t.profile,nearbyAudit:t.nearbyAudit,
    graphFirstUnreachable:t.graph?.firstUnreachableStage,originComponent:t.graph?.starts,destinationComponent:t.graph?.ends,
    timing:t.timing,officialNotice:t.officialNotice,savedCandidates:t.savedCandidates})),
  routes:r.routes.map(x=>({id:x.id,distance:x.distance,seconds:x.seconds,status:x.movement.status,ranking:x.ranking,lastMeter:x.lastMeter}))});
const combinations=[...now,...actual.rows,...actual.regression,...actual.personalized,actual.projection];
for(const item of combinations){
  assert.equal(item.providersAttempted,0,item.id);
  for(const [i,r] of item.routes.entries()){
    assert.ok(!r.routeAssessment?.failed.length&&!r.segmentRisks?.some(x=>x.userConstraintCompatibility==="failed"),item.id);
    if(item.traces[0]?.profile.wheelchair)assert.notEqual(r.knownSteps,true,item.id);
    const prev=item.routes[i-1];
    if(prev?.ranking&&r.ranking&&prev.ranking.grade===r.ranking.grade)assert.ok(prev.ranking.score>=r.ranking.score,item.id);
    if(r.ranking?.evidence)assert.ok(r.ranking.evidence.anyRecordedMeters<=r.ranking.evidence.assessedMeters,item.id);
  }
}
const failed=last.rows.filter(r=>!r.routes.length);
assert.equal(failed.length,13);
const failureDetails=failed.map(r=>({id:r.id,phase14:compact(r),phase15:compact(actual.rows.find(x=>x.id===r.id))}));
const percentile=nums=>{
  const values=[...nums].sort((a,b)=>a-b);
  return {count:values.length,medianMs:values[Math.floor(values.length/2)]??null,p95Ms:values[Math.ceil(values.length*.95)-1]??null};
};
const stats=group=>({total:group.length,generated:group.filter(r=>r.routes.length).length,
  states:Object.fromEntries(["complete_connected","approach_only","endpoint_unverified","blocked","no_route"].map(s=>[s,group.filter(r=>rawStatus(r)===s).length])),
  verifiedWheelchair:0,timing:percentile(group.flatMap(r=>r.elapsedMs))});
const original21=actual.rows.slice(0,21);
assert.deepEqual(last.rows.map(r=>[r.id,r.origin.id,r.destination.id]),original21.map(r=>[r.id,r.origin.id,r.destination.id]));
const strategyRuns=actual.personalized.map(compact);
const selected=id=>actual.personalized.find(r=>r.id===id)?.routes[0];
const profileAudit={sameConditionsSameRoute:selected("solo")?.id===selected("companion_same_conditions")?.id,
  explicitDistanceCandidateCounts:["solo","companion_explicit_distance"].map(id=>actual.personalized.find(o=>o.id===id)?.routes.length),
  results:strategyRuns.filter(r=>r.id==="solo"||r.id.startsWith("companion"))};
const normal=now.find(r=>r.id==="A");
const prompts=["왜 이 경로가 1순위야?","다른 길은 없어?","이 경로에서 확인되지 않은 구간은 어디야?"];
const aiAnswers=prompts.map(question=>{
  const intent=rankingIntent(question),answer=rankedAnswer(intent,normal.routes,normal.routes[0]);
  const cited=normal.routes.find(x=>x.id===answer.routeId);
  assert.ok(cited);
  assert.ok(answer.text.includes(cited.distance.toFixed(1)+"m"));
  return {question,intent,answer,matchedApiRoute:cited.id,matchedDistanceMeters:cited.distance};
});
const stageTraces=combinations.flatMap(r=>r.traces).flatMap(t=>t?.timing?[t.timing]:[]);
const stageNames=[...new Set(stageTraces.flatMap(Object.keys))];
const comparison={fixedAt:now[0].traces[0].checkedAt,legacyBefore:stats(old),legacyAfter:stats(now),placesBefore:stats(last.rows),
  placesAfterSame21:stats(original21),placesExpanded:stats(actual.rows),generalBefore:stats(last.regression),generalAfter:stats(actual.regression),
  preservedFirst:now.filter((r,i)=>r.routes[0]&&r.routes[0].id===old[i].routes[0]?.id).length,
  knownViolations:0,stageTiming:Object.fromEntries(stageNames.map(name=>[name,percentile(stageTraces.flatMap(t=>t[name]==null?[]:[t[name]]))]))};
const evidenceRows=combinations.flatMap(run=>run.routes.flatMap(route=>route.ranking?[{od:run.id,id:route.id,
  coverage:route.ranking.coverage,unknownRatio:route.ranking.unknownRatio,knownRisk:route.ranking.knownRisk,...route.ranking.evidence}]:[]));
await Promise.all([
  write("phase14_failure_diagnosis",failureDetails),
  write("pedestrian_graph_recovery",graphAudit),
  write("endpoint_snap_improvements",{radiusMeters:35,diagnosticOnlyRadiusMeters:120,candidateCap:3,projection:compact(actual.projection),
    routes:actual.rows.map(r=>({id:r.id,coordinates:[r.origin.position,r.destination.position],snaps:r.traces.map(t=>t.outdoorSnaps)}))}),
  write("route_generation_benchmark",{...comparison,places:actual.rows.map(compact)}),
  write("alternative_route_quality",combinations.map(r=>({id:r.id,candidates:r.routes.length,
    topPairOverlap:r.routes[1]?routeGeometryOverlap(r.routes[0].geometry,r.routes[1].geometry,false):null}))),
  write("accessibility_uncertainty_model",{estimatedRisk:"null in absence of calibrated evidence",knownRisk:"record-based relative index; failed checks excluded",
    coverage:"recorded proportions from condition and contextual evidence",unresolved:"distance of segments with any unresolved applicable property; independent from anyRecordedMeters",
    fieldVerified:false}),
  write("evidence_coverage_validation",evidenceRows),
  write("personalized_ranking_results",strategyRuns),
  write("solo_companion_comparison",profileAudit),
  write("ai_routing_integration_tests",{deterministicGroundedAnswers:aiAnswers,matchRate:1,browser,openAiLiveTest:false}),
  write("place_recommendation_tests",{searches:actual.searches,browser,routeAwareSource:"local searchable OSM and real route API",
    routedPlaceBenchmarks:actual.rows.filter(r=>r.origin.id==="phase7:sinchon"&&r.destination.category==="카페").map(compact)}),
  write("phase14_phase15_comparison",comparison),
  write("remaining_core_routing_gaps",{failedCases:actual.rows.filter(r=>!r.routes.length).map(compact),noFieldVerification:true,
    verifiedPhysicalConnectionsAdded:0,externalRoutingLiveTest:false}),
]);
console.log(JSON.stringify({comparison,graphAudit,browser,profileAudit:{same:profileAudit.sameConditionsSameRoute,counts:profileAudit.explicitDistanceCandidateCounts},
  failedAudit:failureDetails.map(x=>[x.id,x.phase15.failures,x.phase15.scope.map(s=>s.nearbyAudit)])}));