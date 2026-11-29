import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {inspectionPriorities,rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";
import {rankedAnswer,rankingIntent} from "../app/ranked-route-chat.ts";

const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(name,value)=>fs.writeFile(new URL("phase11_5/"+name+".json",root),JSON.stringify(value,null,2)+"\n");
const historical=await read("phase11/route_candidates.json");
const rerun=await read("phase11_5/live/route_candidates.json");
const profiles=await read("phase11_5/live/profiles.json");
const compact=route=>({id:route.id,meters:route.distance,estimatedSeconds:route.seconds,ranking:route.ranking,
  recordedProvider:route.recordedProvider??false,lastMeter:route.lastMeter});
const select=(data,suite)=>data[suite].filter(row=>row.profile==="wheelchair");
const fixed=[];
const current=[];
const segments=[];
const inspections=[];
const stability=[];
const uncertainty=[];
const pairs=[];
const elapsed=[];
const allHttp=[];
const initialMemory=process.memoryUsage().heapUsed;
for(const suite of ["ae","service"]){
  const oldRows=select(historical,suite);
  const currentRows=select(rerun,suite);
  assert.deepEqual(oldRows.map(r=>r.id),currentRows.map(r=>r.id));
  for(let i=0;i<oldRows.length;i++){
    const before=oldRows[i], now=currentRows[i];
    const start=performance.now();
    const replay=rankWheelchairRoutes(before.routes);
    const elapsedMs=performance.now()-start;
    elapsed.push(elapsedMs);
    const key={suite,id:before.id};
    fixed.push({...key,elapsedMs,displayedCandidateCount:before.routes.length,
      oldGeneratedCount:before.summary?.generated??0,
      oldRanked:before.routes.filter(r=>r.ranking?.rank!=null).length,
      oldSelection:before.routes.find(r=>r.ranking?.rank===1)?.id??null,
      oldRoutes:before.routes.map(compact),newRoutes:replay.routes.map(compact),newSummary:replay.summary});
    current.push({...key,elapsedMs:now.elapsedMs,generatedAtRanking:now.summary?.generated??0,
      comparisonPossible:Boolean(now.summary?.pairwiseResults.some(p=>p.grade===now.routes[0]?.ranking.grade)),
      rejectedByProvider:now.providerRejected,summary:now.summary,routes:now.routes.map(compact),
      reasons:now.reasons,localFailures:now.localFailures});
    segments.push({...key,routes:now.routes.map(r=>({routeId:r.id,source:r.source,
      matchedEvidenceSegments:r.segmentRisks?.filter(s=>s.source.length).length??0,
      totalSegments:r.segmentRisks?.length??0,segments:r.segmentRisks??[]}))});
    inspections.push({...key,scope:"displayed_candidates_only",entries:inspectionPriorities(now.routes,now.routes,"wheelchair_unspecified")});
    stability.push({...key,entries:now.summary?.rankingStability??[],
      candidates:now.routes.map(r=>({id:r.id,grade:r.ranking.grade,topFraction:r.ranking.stability}))});
    uncertainty.push({...key,flags:now.summary?.uncertaintyFlags??[],routes:now.routes.map(r=>({id:r.id,
      unknownDistanceRatio:r.ranking.unknownRatio,criticalUnknownRatio:r.ranking.criticalUnknownRatio,
      coverage:r.ranking.coverage,knownRisk:r.ranking.knownRisk,gaps:r.criticalGaps??[]}))});
    pairs.push({...key,entries:now.summary?.pairwiseResults??[]});
  }
}
for(const row of [...rerun.ae,...rerun.service])allHttp.push(...row.elapsedMs);
const duration=list=>{
  const ordered=[...list].sort((a,b)=>a-b);
  return {n:list.length,meanMs:list.reduce((a,b)=>a+b,0)/list.length,
    medianMs:ordered[Math.floor(ordered.length/2)],p95Ms:ordered[Math.ceil(.95*list.length)-1]};
};
const profileOutput=profiles.map(row=>({id:row.id,conditions:row.conditions,
  elapsedMs:row.elapsedMs,routes:row.routes.map(compact),rejectedByProvider:row.providerRejected,reasons:row.reasons}));
const a=rerun.ae.find(r=>r.id==="A"&&r.profile==="wheelchair");
const chatPrompts=["왜 이 경로가 1순위야?","2순위보다 얼마나 좋은 거야?","어떤 점에서 더 좋아?","경로의 위험 요소는 뭐야?",
  "다른 경로를 추천해줘.","내 조건에 가장 적합한 경로가 뭐야?","추천을 정확하게 하려면 무엇을 더 확인해야 해?"];
const chat=chatPrompts.map(prompt=>{
  const intent=rankingIntent(prompt);
  assert.ok(intent,prompt);
  const answer=rankedAnswer(intent,a.routes,a.routes[0]);
  assert.ok(a.routes.some(r=>r.id===answer.routeId));
  return {prompt,intent,answer};
});
const counts=Object.fromEntries(["ae","service"].map(suite=>{
  const frozen=fixed.filter(r=>r.suite===suite), live=current.filter(r=>r.suite===suite);
  return [suite,{total:live.length,oldRanked:frozen.filter(r=>r.oldRanked).length,
    frozenRanked:frozen.filter(r=>r.newSummary.selectedRouteId).length,
    shaped:live.filter(r=>r.routes.length).length,gradeA:live.filter(r=>r.routes[0]?.ranking.grade==="A").length,
    gradeB:live.filter(r=>r.routes[0]?.ranking.grade==="B").length,
    pairwise:live.filter(r=>r.comparisonPossible).length,returnedCandidates:live.reduce((n,r)=>n+r.routes.length,0),
    providerRejected:live.reduce((n,r)=>n+r.rejectedByProvider,0),
    generatedAtRanking:live.reduce((n,r)=>n+r.generatedAtRanking,0)}];
}));
const performanceSummary={historicalPerformance:null,frozenRanking:duration(elapsed),http:duration(allHttp),
  scriptHeapDeltaBytes:process.memoryUsage().heapUsed-initialMemory,
  memoryScope:"single offline process delta, includes artifact construction, not peak/server heap"};
const report={historicalAt:historical.evaluatedAt,rerunAt:rerun.evaluatedAt,
  frozenScope:"same archived displayed candidates and original eligibility, no historical granular segment evidence",
  rerunScope:"same OD IDs and default profiles, local graph and saved provider geometries, current entrance time",
  httpRequests:rerun.httpRequests,counts,performance:performanceSummary};
await Promise.all([
  write("ranking_algorithm_comparison",{...report,a:current.find(r=>r.suite==="ae"&&r.id==="A"),chat}),
  write("pairwise_ranking_results",pairs),
  write("segment_risk_assessment",segments),
  write("ranking_stability_results",stability),
  write("accessibility_uncertainty_analysis",uncertainty),
  write("active_learning_priorities",{uses:"offline counterfactual only, no observations or graph edits",rows:inspections}),
  write("user_profile_ranking_results",{baseline:a.routes.map(compact),rows:profileOutput}),
  write("phase11_phase11_5_comparison",{...report,frozen:fixed,rerun:current}),
  write("adaptive_learning_readiness",{verifiedPairsAvailable:0,trainingRun:false,productionModel:"deterministic",
    minimumDevelopmentGate:{trainingPairs:100,evaluationPairs:50,accuracyGain:.03,profileEvaluationPairs:10,
      profileObservedOutcomes:10,repeatability:1,constraintViolations:0},requiresConsent:true,
    requiresGeographicAndTemporalHoldout:true,modelPromotion:"manual review only",rollback:"keep deterministic ranker active"}),
]);
console.log(JSON.stringify({...report,ae:current.filter(x=>x.suite==="ae").map(x=>({id:x.id,
  routes:x.routes.map(r=>[r.ranking.grade,r.meters,r.ranking.score,r.ranking.stability])})),
  profiles:profileOutput.map(x=>[x.id,x.routes.map(r=>r.meters),x.rejectedByProvider])}));