import type { Edge, Tags } from "./network";

export const wheelchairModes = {
  verified:{label:"접근성 확인 경로",weight:0},
  uncertainty_minimized:{label:"불확실성 최소화",weight:16},
  balanced:{label:"거리·불확실성 균형",weight:1},
  distance_first:{label:"거리 우선",weight:0},
} as const;
export type WheelchairMode = keyof typeof wheelchairModes;
export type AccessState = "verified_accessible"|"verified_inaccessible"|"unknown";
const restricted = ["no","private","customers","destination","delivery","permit","use_sidepath"];
const hardBarriers = ["stile","turnstile","block","cycle_barrier","kissing_gate","sump_buster"];
const missing = (value:unknown) => value===null||value===undefined||value===""||value==="unknown";
const numericMeasurement = (value:unknown,pattern:RegExp) =>
  typeof value==="number"?Number.isFinite(value):!missing(value)&&pattern.test(String(value));

// Conservative routing policy for a measured kerb. This is not a design standard.
const maxKerbHeightMeters = 0.05;
function kerbHeightMeters(value: string | undefined) {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|m)?$/i);
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  return Number(match[1]) / (unit === "mm" ? 1000 : unit === "cm" ? 100 : 1);
}

export function assessWheelchair(edge:Edge,nodeTags:Tags[]=[],needsSlope=false,legacyKerb=true) {
  const tags=edge.tags??{};
  const sources=[tags,...nodeTags];
  const reasons:string[]=[];
  for (const tag of sources) {
    if (restricted.includes(tag.foot??tag.access??"")||tag.locked==="yes"||
      tag["foot:conditional"]||tag["access:conditional"]||tag["wheelchair:conditional"]) reasons.push("보행 또는 휠체어 통행 제한");
    if (tag.wheelchair==="no"||hardBarriers.includes(tag.barrier??"")) reasons.push("휠체어 통행 불가 또는 장벽");
  }
  if (edge.highway==="steps"||tags.steps==="yes"||Number(tags.step_count)>0||
      nodeTags.some(tag=>tag.highway==="steps"||tag.steps==="yes")) reasons.push("계단");
  if (edge.wheelchair===false||edge.status==="rejected"||["prohibited","restricted","conditional_review"].includes(edge.access))
    reasons.push("경로 데이터의 통행 제한");
  const unmeasuredKerb = sources.some(tag =>
    (tag.kerb === "raised" || tag.kerb === "yes" || tag.barrier === "kerb") &&
    kerbHeightMeters(tag["kerb:height"]) === null &&
    !["lowered", "flush"].includes(tag.kerb ?? ""));
  if (legacyKerb&&sources.some(tag => (kerbHeightMeters(tag["kerb:height"]) ?? 0) > maxKerbHeightMeters))
    reasons.push("연석 높이가 경로 탐색 기준 5cm 초과");
  const unknown:string[]=[];
  if (unmeasuredKerb) unknown.push("연석 높이 미확인");
  const incline=edge.slope??tags.incline;
  const slopeKnown=numericMeasurement(incline,/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|°)$/)&&
    (!String(incline).endsWith("°")||Math.abs(parseFloat(String(incline)))<90);
  if (!slopeKnown) unknown.push("수치 경사");
  if (!numericMeasurement(tags.width,/^\d+(?:\.\d+)?(?:\s*m)?$/)) unknown.push("폭");
  if (missing(tags.surface)) unknown.push("표면 재질");
  if (missing(tags.smoothness)) unknown.push("노면 상태");
  if (missing(tags.kerb)&&missing(tags["kerb:height"])&&missing(tags["step:height"])&&
      !nodeTags.some(tag=>!missing(tag.kerb)||!missing(tag["kerb:height"]))) unknown.push("단차");
  const elevator=edge.highway==="elevator"||sources.some(tag=>tag.elevator==="yes"||tag.highway==="elevator");
  const barrier=sources.some(tag=>!missing(tag.barrier)&&tag.barrier!=="no"&&tag.barrier!=="kerb"&&tag.wheelchair!=="yes");
  const explicitYes=edge.wheelchair===true||tags.wheelchair==="yes";
  if (!explicitYes) unknown.push("휠체어 통행 가능 여부");
  if (elevator) unknown.push("엘리베이터 운행·진입");
  if (barrier) unknown.push("장벽 통과 여부");
  if (["service_review","permissive"].includes(edge.access)) unknown.push("보행 허용 조건");
  if (tags.wheelchair==="limited") unknown.push("휠체어 통행 제한 조건");
  const state:AccessState=reasons.length?"verified_inaccessible":
    explicitYes&&!elevator&&!barrier&&!unmeasuredKerb&&tags.wheelchair!=="limited"&&
      !["service_review","permissive"].includes(edge.access)&&!(needsSlope&&!slopeKnown)?"verified_accessible":"unknown";
  return {state,unknown,reasons:[...new Set([...reasons,...unknown])],
    score:state==="verified_inaccessible"?null:(state==="unknown"?.65:0)+.35*Math.min(1,unknown.length/7),
    source:edge.source,snapshotAt:edge.snapshotAt??null,
    context:{
      crossing:tags.crossing??null,bridge:tags.bridge??null,tunnel:tags.tunnel??null,
      layer:tags.layer??null,level:tags.level??null,ramp:tags.ramp??tags["ramp:wheelchair"]??null,
      barrier:tags.barrier??null,elevator,
    },
  };
}

export type AccessEvidence=ReturnType<typeof assessWheelchair>;
export function wheelchairCost(distance:number,evidence:AccessEvidence,mode:WheelchairMode) {
  if (!Number.isFinite(distance)||distance<0||evidence.score===null||
      (mode==="verified"&&evidence.state!=="verified_accessible")) return Infinity;
  return distance*(1+wheelchairModes[mode].weight*evidence.score);
}
export function uncertaintySummary(parts:{distance:number;evidence:AccessEvidence}[]) {
  let total=0,unknownDistance=0,confirmedDistance=0,weighted=0,unknownSegments=0,blocked=false;
  const reasons=new Map<string,number>();
  for (const {distance,evidence} of parts) {
    if (!Number.isFinite(distance)||distance<=0) continue;
    total+=distance;
    if (evidence.state==="unknown") {unknownDistance+=distance;unknownSegments++;}
    else if (evidence.state==="verified_accessible") confirmedDistance+=distance;
    else blocked=true;
    weighted+=distance*(evidence.score??0);
    for (const reason of evidence.unknown) reasons.set(reason,(reasons.get(reason)??0)+distance);
  }
  return {confirmedDistance,unknownDistance,unknownSegments,unknownRatio:total?unknownDistance/total:0,blocked,
    score:total?weighted/total:0,
    reasons:[...reasons].sort((a,b)=>b[1]-a[1]).map(([reason])=>reason),
    method:"osm-tag-heuristic-v1",estimatedPassabilityProbability:null,modelVersion:null,
    calibrationStatus:"uncalibrated",sampleSize:null,confidenceInterval:null,evidenceSource:"OSM and explicit graph attributes"};
}
