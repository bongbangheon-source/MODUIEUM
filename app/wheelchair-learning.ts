import type { DisplayRoute } from "./external-route-types.ts";

export function rankingFeatures(route:DisplayRoute) {
  return {
    knownRisk:route.ranking?.knownRisk??null, criticalUnknownRatio:route.ranking?.criticalUnknownRatio??null,
    evidenceCoverage:route.ranking?.coverage??null, grade:route.ranking?.grade??null,
    unknownDistanceRatio:route.ranking?.unknownRatio??null, criticalGapCount:route.ranking?.criticalCount??null,
    distance:route.distance, estimatedSeconds:route.seconds,
  };
}

export type FeatureVector=ReturnType<typeof rankingFeatures>;
export type VerifiedPair={
  id:string; consent:boolean; source:"field"|"verified_report"; approved:boolean;
  observedAt:string; corridor:string; segmentIds:string[]; profile:string;
  left:FeatureVector; right:FeatureVector; preferred:"left"|"right";
  leftFailed:boolean; rightFailed:boolean; leftObstacle:boolean|null; rightObstacle:boolean|null;
};
export interface RankingModel {
  version:string;
  score(features:FeatureVector):number;
}

export function validateLearningSplit(train:VerifiedPair[], evaluation:VerifiedPair[]) {
  const all=[...train,...evaluation];
  if(all.some(p=>p.consent!==true||p.approved!==true||!["field","verified_report"].includes(p.source)||
    !Number.isFinite(Date.parse(p.observedAt))||!p.corridor||!p.segmentIds.length||!p.profile||
    !["left","right"].includes(p.preferred)||(p.preferred==="left"?p.leftFailed:p.rightFailed)))
    return "unverified_or_invalid_observation";
  if(new Set(all.map(p=>p.id)).size!==all.length)return "duplicate_observation";
  const corridors=new Set(train.map(p=>p.corridor));
  const segments=new Set(train.flatMap(p=>p.segmentIds));
  if(evaluation.some(p=>corridors.has(p.corridor)||p.segmentIds.some(id=>segments.has(id))))return "geographic_leakage";
  const trainCutoff=Math.max(...train.map(p=>Date.parse(p.observedAt)));
  if(evaluation.some(p=>Date.parse(p.observedAt)<=trainCutoff))return "temporal_leakage";
  return null;
}

export function evaluateRankingModel(model:RankingModel, rows:VerifiedPair[]) {
  function summarize(subset:VerifiedPair[]) {
    let errors=0, violations=0, obstacles=0, obstacleKnown=0, stable=0;
    for(const row of subset){
      const left=model.score(row.left),right=model.score(row.right);
      const repeatedLeft=model.score(row.left),repeatedRight=model.score(row.right);
      const valid=Number.isFinite(left)&&Number.isFinite(right);
      const choice=valid?(row.leftFailed?"right":row.rightFailed?"left":
        row.left.grade!==row.right.grade&&row.left.grade==="A"?"left":
        row.left.grade!==row.right.grade&&row.right.grade==="A"?"right":
        left>right?"left":right>left?"right":null):null;
      if(choice!==row.preferred)errors++;
      if(choice==="left"?row.leftFailed:choice==="right"&&row.rightFailed)violations++;
      if(valid&&left===repeatedLeft&&right===repeatedRight)stable++;
      const obstacle=choice==="left"?row.leftObstacle:choice==="right"?row.rightObstacle:null;
      if(obstacle!==null){obstacleKnown++;if(obstacle)obstacles++;}
    }
    return {rows:subset.length,accuracy:subset.length?1-errors/subset.length:null,errors,violations,
      obstacleRate:obstacleKnown?obstacles/obstacleKnown:null,obstacleKnown,
      repeatability:subset.length?stable/subset.length:null};
  }
  return {version:model.version,...summarize(rows),profiles:Object.fromEntries([...new Set(rows.map(row=>row.profile))]
    .map(profile=>[profile,summarize(rows.filter(row=>row.profile===profile))]))};
}

export function compareLearningModels(baseline:RankingModel, candidate:RankingModel, train:VerifiedPair[], evaluation:VerifiedPair[]) {
  const splitError=validateLearningSplit(train,evaluation);
  if(splitError||train.length<100||evaluation.length<50)return {ready:false,reason:splitError??"insufficient_verified_pairs"};
  const control=evaluateRankingModel(baseline,evaluation), challenger=evaluateRankingModel(candidate,evaluation);
  const profilePass=Object.entries(control.profiles).every(([profile,old])=>{
    const next=challenger.profiles[profile];
    return old.rows>=10&&(next.accuracy??0)>=(old.accuracy??0)&&next.violations===0&&
      old.obstacleKnown>=10&&next.obstacleKnown>=old.obstacleKnown&&(next.obstacleRate??1)<=(old.obstacleRate??0);
  });
  const ready=(challenger.accuracy??0)-(control.accuracy??0)>=.03&&challenger.violations===0&&
    challenger.repeatability===1&&profilePass;
  return {ready,reason:ready?"eligible_for_manual_review":"evaluation_gate_failed",control,challenger};
}