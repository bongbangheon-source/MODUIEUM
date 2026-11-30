import type { DisplayRoute } from "./external-route-types.ts";
import { createGeometryOverlap } from "./external-validation.ts";
import type { Position } from "./network.ts";
import type {WheelchairMode} from "./wheelchair";

export type CriticalGap = {kind:"origin"|"destination"|"crossing"|"elevator"|"entrance";position:Position;meters:number};
export type RouteRanking = {
  grade:"A"|"B"; rank:number; score:number; coverage:number; unknownRatio:number; criticalCount:number;
  comparisonUncertain:boolean; observedObstacles:number; closestOverlap:number|null;
  knownRisk:number; criticalUnknownRatio:number|null; stability:number|null; relativeReason:string;
  dominantFactors:string[]; decisiveUnknowns:string[];
  strategy?:WheelchairMode; evidence?:ReturnType<typeof evidenceCoverage>;
};

const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const idOrder=(a:string,b:string)=>a<b?-1:a>b?1:0;
const weights=[[40,25,20,15],[50,20,20,10],[35,30,25,10],[35,25,30,10],[35,20,20,25],[45,20,15,20],[35,35,15,15]];
const factors=["구간 위험","연결 근거","자료 품질","거리·시간"];
const gapKey=(gap:CriticalGap)=>[gap.kind,...gap.position.map(x=>x.toFixed(5))].join(":");
const importantUnknowns=new Set(["steps","width","slope","kerb","two_sided_kerb","elevatorOperation","elevatorLevels"]);

function metrics(route:DisplayRoute) {
  const segments=route.segmentRisks??[];
  const length=segments.reduce((n,s)=>n+s.length,0);
  const critical=segments.filter(s=>s.criticalConnection);
  const criticalLength=critical.reduce((n,s)=>n+s.length,0);
  const assessment=route.routeAssessment;
  const coverage=Math.min(assessment?.totalChecks?assessment.knownChecks/assessment.totalChecks:0,
    clamp(1-(route.evidenceScore??1)));
  const quality=length?segments.reduce((n,s)=>n+s.length*s.evidenceQuality,0)/length:coverage;
  const knownRisk=length?.65*segments.reduce((max,s)=>Math.max(max,s.knownRisk),0)+
    .35*segments.reduce((n,s)=>n+s.length*s.knownRisk,0)/length:0;
  const criticalUnknownRatio=criticalLength?critical.reduce((n,s)=>n+(s.unknownRiskIndicators.length?s.length:0),0)/criticalLength:null;
  const gaps=new Set((route.criticalGaps??[]).map(gapKey)).size;
  const endpointGapMeters=(route.originConnected?0:route.lastMeter?.origin.requestedToGraphMeters??0)+
    (route.destinationConnected?0:route.lastMeter?.destination.requestedToGraphMeters??0);
  const unknownRatio=clamp(Math.max(route.unknownRatio,assessment?.unknownDistanceRatio??0));
  const attributeCoverage=Object.fromEntries(["slope","width","surface","crossing","entrance"].map(attribute=>[
    attribute,length?segments.reduce((n,s)=>n+(s.accessibilityEvidence.some(e=>e.attribute===attribute&&
      (e.state==="recorded"||e.state==="verified")&&!s.unknownRiskIndicators.includes(attribute))?s.length:0),0)/length:null]));
  return {route,coverage,quality,knownRisk,criticalUnknownRatio,gaps,endpointGapMeters,unknownRatio,attributeCoverage};
}

type Metrics=ReturnType<typeof metrics>;
export function evidenceCoverage(route:DisplayRoute) {
  const segments=route.segmentRisks??[];
  const length=segments.reduce((n,s)=>n+s.length,0);
  const fields=["steps","slope","width","kerb","surface","smoothness","crossing","admission","wheelchair"] as const;
  const byAttribute=Object.fromEntries(fields.map(key=>{
    const meters=segments.reduce((n,s)=>n+(s.accessibilityEvidence.some(e=>e.attribute===key&&
      (e.state==="recorded"||e.state==="verified")&&!s.unknownRiskIndicators.includes(key))?s.length:0),0);
    return [key,{meters,ratio:length?meters/length:null}];
  }));
  const anyRecordedMeters=segments.reduce((n,s)=>n+(s.accessibilityEvidence.some(e=>fields.some(key=>key===e.attribute)&&
    (e.state==="recorded"||e.state==="verified")&&!s.unknownRiskIndicators.includes(e.attribute))?s.length:0),0);
  const unresolvedMeters=segments.reduce((n,s)=>n+(s.unknownRiskIndicators.length?s.length:0),0);
  const estimatedMeters=segments.reduce((n,s)=>n+(s.accessibilityEvidence.some(e=>e.state==="estimated")?s.length:0),0);
  return {assessedMeters:length,anyRecordedMeters,unresolvedMeters,estimatedMeters,
    estimatedRisk:null,fieldVerified:false,byAttribute};
}
function rankTier(items:Metrics[], weight:number[], comparisonPool=items, distanceFirst=false) {
  const bestDistance=Math.min(...comparisonPool.map(x=>x.route.distance));
  const bestTime=Math.min(...comparisonPool.filter(x=>Number.isFinite(x.route.seconds)&&x.route.seconds>0).map(x=>x.route.seconds));
  return items.map(item=>{
    const {route,quality,gaps,endpointGapMeters,knownRisk,criticalUnknownRatio,unknownRatio}=item;
    const attached=Number(route.originConnected)+Number(route.destinationConnected);
    const points=[(1-knownRisk)*(.2+.8*quality)*(1-.5*unknownRatio),
      (attached+1/(1+gaps+endpointGapMeters/35+(criticalUnknownRatio??0)))/3,quality,
      .5*bestDistance/route.distance+.5*(Number.isFinite(route.seconds)&&route.seconds>0?bestTime/route.seconds:0)].map((x,i)=>x*weight[i]);
    const raw=Math.min(points.reduce((n,x)=>n+x,0),40+60*quality);
    const score=Math.round((distanceFirst?100*bestDistance/route.distance:Math.max(0,raw-(knownRisk>=.45?35:0)))*10)/10;
    return {...item,points,score,highRisk:knownRisk>=.45};
  }).sort((a,b)=>b.score-a.score||(distanceFirst?a.route.distance-b.route.distance:0)||
    a.knownRisk-b.knownRisk||a.gaps-b.gaps||b.quality-a.quality||a.route.distance-b.route.distance||
    idOrder(a.route.id,b.route.id));
}

export function rankWheelchairRoutes(routes:DisplayRoute[],strategy:WheelchairMode="balanced",allowDetour?:boolean) {
  const geometryOverlap=createGeometryOverlap();
  const excluded:{id:string;grade:"C";reason:string}[]=[];
  const valid=routes.filter(route=>{
    const failed=route.routeAssessment?.failed.length||route.knownSteps===true||
      route.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed");
    const geometry=route.geometry.length>=2&&Number.isFinite(route.distance)&&route.distance>0&&
      route.geometry.every(p=>p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90)&&
      route.geometry.some(p=>p[0]!==route.geometry[0][0]||p[1]!==route.geometry[0][1]);
    if(failed||!geometry)excluded.push({id:route.id,grade:"C",reason:failed?"known_constraint_violation":"invalid_geometry"});
    return !failed&&geometry;
  }).map(metrics);
  const duplicates:{id:string;of:string;overlap:number}[]=[];
  const seen=new Set<string>();
  const tiers=(["A","B"] as const).map(grade=>{
    const matching=valid.filter(x=>(x.route.originConnected&&x.route.destinationConnected)===(grade==="A"));
    const shortest=Math.min(...matching.map(x=>x.route.distance));
    const pool=allowDetour===false?matching.filter(x=>x.route.distance<=shortest*1.15):matching;
    const distanceFirst=strategy==="distance_first";
    const initial=strategy==="uncertainty_minimized"?[25,20,50,5]:weights[0];
    const distinct:(ReturnType<typeof rankTier>[number]&{overlap:number|null})[]=[];
    for(const item of rankTier(pool,initial,pool,distanceFirst)){
      if(seen.has(item.route.id))continue;
      seen.add(item.route.id);
      let overlap:number|null=null;
      const duplicate=distinct.find(other=>{
        const value=geometryOverlap(other.route.geometry,item.route.geometry,false);
        overlap=Math.max(overlap??0,value);
        return value>=.9;
      });
      if(duplicate)duplicates.push({id:item.route.id,of:duplicate.route.id,overlap:overlap??0});
      else distinct.push({...item,overlap});
    }
    const considered=distinct.slice(0,5);
    const pairs=considered.flatMap((a,i)=>considered.slice(i+1).map(b=>{
      const difference=a.score-b.score;
      const outcome= !distanceFirst&&difference>0&&!a.highRisk&&b.highRisk?"known_risk":
        difference===0&&a.knownRisk===b.knownRisk&&a.gaps===b.gaps&&a.quality===b.quality&&
        a.route.distance===b.route.distance?"tie":
        Math.abs(difference)<2||a.quality<.5||b.quality<.5?"uncertain":"score";
      return {grade,firstId:a.route.id,secondId:b.route.id,outcome,preferredId:outcome==="tie"?null:a.route.id,
        scoreDifference:difference,knownRiskDifference:a.knownRisk-b.knownRisk,criticalGapDifference:a.gaps-b.gaps,
        evidenceQualityDifference:a.quality-b.quality,coverageDifference:a.coverage-b.coverage,
        distanceDifference:a.route.distance-b.route.distance,
        secondsDifference:a.route.seconds-b.route.seconds,
        attributeCoverage:[a.attributeCoverage,b.attributeCoverage],
        endpointEvidence:[[a.route.originConnected,a.route.destinationConnected],[b.route.originConnected,b.route.destinationConnected]],
        criticalUnknownRatios:[a.criticalUnknownRatio,b.criticalUnknownRatio]};
    }));
    const scenarios=considered.length&&!distanceFirst?weights.map(weight=>{
      const order=rankTier(considered,weight,pool,distanceFirst).map(item=>item.route.id);
      return {grade,weights:weight,winnerId:order[0],order};
    }):[];

    const display=considered.slice(0,3).map((item,i)=>{
      const related=pairs.filter(p=>p.firstId===item.route.id||p.secondId===item.route.id);
      const comparisonUncertain=item.coverage<.5||related.some(p=>p.outcome==="uncertain"||p.outcome==="tie");
      const rival=related.find(p=>p.firstId===item.route.id)??related[0];
      const distanceDifference=rival?(rival.firstId===item.route.id?1:-1)*rival.distanceDifference:0;
      const coverageDifference=rival?(rival.firstId===item.route.id?1:-1)*rival.coverageDifference:0;
      const reason=distanceFirst?"같은 접속 등급의 조건 충족 후보를 거리순으로 비교했습니다.":
        related.some(p=>p.outcome==="known_risk"&&p.preferredId===item.route.id)?
        "같은 등급의 더 높은 관측 위험 후보보다 우선합니다.":
        related.length===0?"같은 등급에서 비교할 다른 형상이 없습니다.":
        comparisonUncertain?"근거가 제한되어 후보 간 순위가 불확실합니다.":"같은 등급에서 관측 위험과 접근성 근거를 비교했습니다.";
      const relativeReason=(grade==="B"?"보행 형상은 확보됐지만 출발지 또는 목적지 접속은 미확인입니다. ":"")+
        reason+(Math.abs(distanceDifference)>=1?` 비교 후보보다 ${Math.abs(Math.round(distanceDifference))}m ${distanceDifference>0?"깁니다":"짧습니다"}.`:"")+
        (Math.abs(coverageDifference)>=.005?` 접근성 정보 확보율은 ${(Math.abs(coverageDifference)*100).toFixed(1)}%p ${coverageDifference>0?"높습니다":"낮습니다"}.`:"");
      const rank=i+1;
      return {...item.route,role:grade+"등급 "+rank+"순위",recommendationReason:relativeReason,
        ranking:{grade,rank,score:Math.round(item.score*10)/10,coverage:item.coverage,unknownRatio:item.unknownRatio,
          strategy,evidence:evidenceCoverage(item.route),
          criticalCount:item.gaps,comparisonUncertain,knownRisk:item.knownRisk,criticalUnknownRatio:item.criticalUnknownRatio,
          observedObstacles:item.route.segmentRisks?.filter(s=>s.knownRisk>0).length??item.route.observedObstacles??0,
          closestOverlap:item.overlap,stability:considered.length>1&&scenarios.length?scenarios.filter(s=>s.winnerId===item.route.id).length/scenarios.length:null,
          relativeReason,dominantFactors:item.points.map((point,index)=>({point,name:factors[index]}))
            .sort((a,b)=>b.point-a.point).slice(0,2).map(x=>x.name),
          decisiveUnknowns:[...new Set([...(item.route.criticalGaps??[]).map(gap=>gap.kind),
            ...(item.route.segmentRisks??[]).flatMap(segment=>segment.unknownRiskIndicators.filter(key=>importantUnknowns.has(key)))])],
        } satisfies RouteRanking};
    });
    return {distinct,pairs,scenarios,display};
  });
  const displayed=tiers.flatMap(t=>t.display).slice(0,3);
  const selected=displayed[0];
  return {routes:displayed,summary:{generated:routes.length,distinct:tiers.reduce((n,t)=>n+t.distinct.length,0),
    rankable:tiers[0].distinct.length,approaches:tiers[1].distinct.length,
    hardRejected:excluded.filter(x=>x.reason==="known_constraint_violation").length,excluded,duplicates,
    consideredIds:tiers.flatMap(t=>t.distinct.slice(0,5).map(x=>x.route.id)),
    selectedRouteId:selected?.id??null,rankingScore:selected?.ranking.score??null,
    pairwiseResults:tiers.flatMap(t=>t.pairs),rankingStability:tiers.flatMap(t=>t.scenarios),
    dominantFactors:selected?.ranking.dominantFactors??[],decisiveUnknowns:selected?.ranking.decisiveUnknowns??[],
    evidenceCoverage:selected?.ranking.coverage??null,
    uncertaintyFlags:[...(selected?.ranking.comparisonUncertain?["limited_comparison_evidence"]:[]),
      ...(selected?.ranking.grade==="B"?["endpoint_connection_unknown"]:[]),
      ...(selected&&!selected.segmentRisks?.length?["segment_risk_unavailable"]:[])]}};
}

export function inspectionPriorities(routes:DisplayRoute[], ranked=rankWheelchairRoutes(routes).routes, profile="unspecified") {
  const selected=ranked[0];
  if(!selected)return [];
  const sites=new Map<string,{position:Position;attribute:string;segments:Set<string>;ids:Set<string>;
    sources:Set<string>;critical:boolean}>();
  function add(routeId:string,position:Position,attribute:string,critical:boolean,segmentId?:string,sources:string[]=[]){
    const key=[attribute,...position.map(v=>v.toFixed(5))].join(":");
    const site=sites.get(key)??{position,attribute,segments:new Set(),ids:new Set(),sources:new Set(),critical:false};
    site.ids.add(routeId);
    if(segmentId)site.segments.add(segmentId);
    sources.forEach(source=>site.sources.add(source));
    site.critical||=critical;
    sites.set(key,site);
  }
  for(const route of routes){
    if(!route.geometry.length)continue;
    for(const gap of route.criticalGaps??[])add(route.id,gap.position,gap.kind,true);
    for(const segment of route.segmentRisks??[])for(const attribute of segment.unknownRiskIndicators.filter(x=>importantUnknowns.has(x)))
      add(route.id,segment.position,attribute,segment.criticalConnection,segment.segmentId,
        segment.accessibilityEvidence.find(e=>e.attribute===attribute)?.sourceIds??[]);
  }
  const shortlist=[...sites].filter(([,site])=>site.ids.has(selected.id)).sort(([a,x],[b,y])=>
    Number(y.critical)-Number(x.critical)||x.ids.size-y.ids.size||idOrder(a,b)).slice(0,16);
  return shortlist.map(([key,site])=>{
    const candidateIds=[...site.ids].sort();
    const exclude=new Set(candidateIds);
    const blockedChoiceId=rankWheelchairRoutes(routes.filter(r=>!exclude.has(r.id))).routes[0]?.id??null;
    const favorable=routes.map(route=>!exclude.has(route.id)?route:{
      ...route,criticalGaps:route.criticalGaps?.filter(gap=>!["entrance","crossing","elevator"].includes(gap.kind)||gapKey(gap)!==key),
      segmentRisks:route.segmentRisks?.map(segment=>!site.segments.has(segment.segmentId)?segment:{
        ...segment,unknownRiskIndicators:segment.unknownRiskIndicators.filter(indicator=>indicator!==site.attribute),
      }),
    });
    const favorableChoiceId=rankWheelchairRoutes(favorable).routes[0]?.id??null;
    return {position:site.position,attribute:site.attribute,critical:site.critical,segmentIds:[...site.segments].sort(),
      sourceIds:[...site.sources].sort(),profile,candidateIds,currentChoiceId:selected.id,blockedChoiceId,
      decisive:blockedChoiceId!==selected.id||favorableChoiceId!==selected.id,favorableChoiceId,
      favorableAssumption:"hypothetically clear just this internal indicator; endpoints and observed evidence stay unchanged",
      blockedAssumption:"finding rules out the affected candidates for this profile"};
  }).sort((a,b)=>Number(b.decisive)-Number(a.decisive)||Number(b.critical)-Number(a.critical)||
    a.candidateIds.length-b.candidateIds.length).slice(0,8);
}
