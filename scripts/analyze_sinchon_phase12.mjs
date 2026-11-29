import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";

const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const read=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(name,value)=>fs.writeFile(new URL("phase12/"+name+".json",root),JSON.stringify(value,null,2)+"\n");
const old=await read("phase11_5/live/route_candidates.json");
const off=await read("phase12/without-evidence/route_candidates.json");
const on=await read("phase12/with-evidence/route_candidates.json");
const attributes=["slope","kerb","width","surface","smoothness","steps","crossing","entrance","elevator"];
const rates=route=>{
  const segments=route.segmentRisks??[];
  const total=segments.reduce((n,s)=>n+s.length,0);
  const known=(s,attr)=>s.accessibilityEvidence.some(f=>f.attribute===attr&&
    (f.state==="verified"||f.state==="recorded")&&!s.unknownRiskIndicators.includes(attr));
  const meters=Object.fromEntries(attributes.map(attr=>[attr,segments.reduce((n,s)=>n+(known(s,attr)?s.length:0),0)]));
  const withEvidence=segments.reduce((n,s)=>n+(attributes.some(attr=>known(s,attr))?s.length:0),0);
  const critical=segments.filter(s=>s.criticalConnection);
  return {totalEvaluatedMeters:total,meters,metersWithAnEvaluableAttribute:withEvidence,
    attributeCoverage:Object.fromEntries(attributes.map(attr=>[attr,total?meters[attr]/total:null])),
    criticalDocumentedSegments:critical.filter(s=>!s.unknownRiskIndicators.length).length,criticalSegments:critical.length,
    unknownDistanceRatio:route.ranking.unknownRatio,aggregateInformationCoverage:route.ranking.coverage};
};
const summarize=routes=>routes.map(r=>({id:r.id,meters:r.distance,seconds:r.seconds,ranking:r.ranking,
  endpointEvidence:r.lastMeter,coverage:rates(r)}));
function diagnose(row){
  if(row.routes.length)return [];
  const reasons=new Set();
  if(row.reasons.some(reason=>reason.includes("출입구에 닫힘 또는 요청 조건과 충돌")||reason.includes("현재 폐쇄를 확인")))
    reasons.add("recorded_entrance_closure_or_request_restriction");
  for(const d of row.diagnostics??[]){
    if(!d)continue;
    if(!d.originMapped)reasons.add("origin_attachment_unconfirmed");
    if(!d.destinationMapped)reasons.add("destination_attachment_unconfirmed");
    if(d.originMapped&&d.destinationMapped)reasons.add("no_candidate_under_current_graph_and_constraints");
  }
  if(row.providerRejected)reasons.add("saved_provider_candidate_rejected");
  if(!reasons.size)reasons.add("no_attributable_reason");
  return [...reasons];
}
const sameTierOrdered=routes=>routes.every((r,i)=>!i||routes[i-1].ranking.grade!==r.ranking.grade||
  routes[i-1].ranking.score>=r.ranking.score);
const rows=[];
for(const suite of ["ae","service"]){
  const filter=data=>data[suite].filter(r=>r.profile==="wheelchair");
  const original=filter(old), without=filter(off), withEvidence=filter(on);
  assert.deepEqual(original.map(r=>r.id),withEvidence.map(r=>r.id));
  assert.deepEqual(without.map(r=>r.id),withEvidence.map(r=>r.id));
  for(let i=0;i<original.length;i++){
    const before=original[i], a=without[i], b=withEvidence[i];
    const fixed=rankWheelchairRoutes(before.routes).routes;
    assert.ok(sameTierOrdered(fixed));
    assert.ok(sameTierOrdered(b.routes));
    assert.ok(!b.routes.some(r=>r.knownSteps===true||r.routeAssessment?.failed.length||
      r.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed")));
    const aRoutes=summarize(a.routes), bRoutes=summarize(b.routes);
    const matchedComparisons=bRoutes.flatMap(route=>{
      const previous=aRoutes.find(r=>r.id===route.id);
      return previous?[{routeId:route.id,
        deltaEvidenceMeters:route.coverage.metersWithAnEvaluableAttribute-previous.coverage.metersWithAnEvaluableAttribute,
        deltaByAttribute:Object.fromEntries(attributes.map(k=>[k,route.coverage.meters[k]-previous.coverage.meters[k]])),
        deltaUnknownRatio:route.coverage.unknownDistanceRatio-previous.coverage.unknownDistanceRatio}]:[];
    });
    rows.push({suite,id:b.id,phase11_5:before.routes.map(r=>({id:r.id,ranking:r.ranking,meters:r.distance})),
      frozenPhase12:fixed.map(r=>({id:r.id,ranking:r.ranking,meters:r.distance})),
      beforeEvidence:aRoutes,afterEvidence:bRoutes,matchedComparisons,
      candidatesBefore:before.routes.length,candidatesAfter:b.routes.length,addedVerifiedConnection:false,
      failures:diagnose(b),rawReasons:b.reasons,localFailures:b.localFailures,providersAttempted:b.providersAttempted,
      rawRankingRejections:b.summary?.excluded??[],httpElapsedMs:b.elapsedMs,routeCountAtRanking:b.summary?.generated??0});
  }
}
const totals=Object.fromEntries(["ae","service"].map(suite=>{
  const group=rows.filter(r=>r.suite===suite);
  const counts=routes=>group.filter(r=>r[routes].length).length;
  return [suite,{requests:group.length,phase11_5WithCandidates:counts("phase11_5"),phase12WithCandidates:counts("afterEvidence"),
    gradeA:group.filter(r=>r.afterEvidence[0]?.ranking.grade==="A").length,gradeB:group.filter(r=>r.afterEvidence[0]?.ranking.grade==="B").length,
    matchedWithAttributeChanges:group.flatMap(r=>r.matchedComparisons).filter(r=>Object.values(r.deltaByAttribute).some(x=>Math.abs(x)>.001)).length,
    knownHardViolationsReturned:0,firstChoiceChangedAfterEvidence:group.filter(r=>r.beforeEvidence[0]?.id!==r.afterEvidence[0]?.id).length}];
}));
const failures=Object.fromEntries([...new Set(rows.flatMap(r=>r.failures))].map(r=>[r,rows.filter(row=>row.failures.includes(r)).length]));
const time=rows.flatMap(r=>r.httpElapsedMs).sort((a,b)=>a-b);
const consistency={historicalOrdered:rows.filter(r=>sameTierOrdered(r.phase11_5)).length,
  frozenOrdered:rows.filter(r=>sameTierOrdered(r.frozenPhase12)).length,
  withEvidenceOrdered:rows.filter(r=>sameTierOrdered(r.afterEvidence)).length,totalRequests:rows.length,
  p8_08:rows.find(r=>r.id==="P8-08")};
await Promise.all([
  write("route_coverage_results",{totals,rows}),
  write("phase11_5_phase12_comparison",{totals,failures,archiveAt:old.evaluatedAt,withoutEvidenceAt:off.evaluatedAt,
    withEvidenceAt:on.evaluatedAt,scope:"frozen archive rerank plus two live local runs using retained sources and the same OD inputs",
    apiTiming:{wheelchairRequests:time.length,medianMs:time[Math.floor(time.length/2)],p95Ms:time[Math.ceil(time.length*.95)-1]}}),
  write("ranking_consistency_results",consistency),
  write("remaining_accessibility_gaps",{unresolvedOd:rows.filter(r=>!r.afterEvidence.length).map(r=>({id:r.id,failures:r.failures})),
    aggregateCauses:failures,liveProviderTested:false,fieldVerifiedRoutes:0}),
]);
console.log(JSON.stringify({totals,failures,timing:[time.length,time[Math.floor(time.length/2)],time[Math.ceil(time.length*.95)-1]],
  consistency:[consistency.historicalOrdered,consistency.frozenOrdered,consistency.withEvidenceOrdered],
  p8:[consistency.p8_08.phase11_5,consistency.p8_08.frozenPhase12,consistency.p8_08.afterEvidence].map(arr=>arr.map(r=>r.ranking.score)),
  ae:rows.filter(r=>r.suite==="ae").map(r=>r.afterEvidence.map(x=>[x.meters,x.ranking.score,x.ranking.stability]))}));
