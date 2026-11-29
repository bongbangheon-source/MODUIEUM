import {contextualUncertainty, meterValue, type Attribute, type Observation, type SegmentKind} from "./accessibility-evidence.ts";
import type {Position} from "./network.ts";
import {slopePercent, type checkPassage, type CheckName, type PassageLimits} from "./route-accessibility.ts";

export type RiskSegment = {
  segmentId:string; position:Position; length:number; kind:SegmentKind;
  accessibilityEvidence:{attribute:Attribute;state:"verified"|"recorded"|"estimated"|"unknown"|"conflicting";
    values:(string|number|boolean)[];sourceIds:string[];
    provenance?:{sourceId:string;collectedAt:string|null;updatedAt:string|null;observedAt:string|null;method:string}[]}[];
  knownRisk:number; unknownRiskIndicators:string[]; evidenceQuality:number; source:string[];
  lastObservedAt:string|null; criticalConnection:boolean; userConstraintCompatibility:"failed"|"unknown"|"recorded";
  additionalFailedChecks?:CheckName[];
};

export function evaluateWheelchairSegment(segmentId:string, position:Position, length:number, kind:SegmentKind,
  facts:Observation[], passage:ReturnType<typeof checkPassage>|undefined, limits:PassageLimits,
  additionalFailedChecks:CheckName[]=[]):RiskSegment {
  const context=contextualUncertainty(kind,facts);
  const attributes=[...new Set<Attribute>([...context.known,...context.missing,...context.conflicts,...context.partial,
    ...facts.map(f=>f.attribute)])].sort();
  const supporting=(attribute:Attribute)=>!["step_count","tactile_paving","elevator_operation"].includes(attribute);
  const evidence=attributes.map(attribute=>{
    const input=facts.filter(f=>f.attribute===attribute&&f.value!=null);
    const recorded=input.filter(f=>f.source.evidenceLevel!=="inferred");
    const trusted=recorded.some(f=>f.source.sourceType==="field"&&f.source.evidenceLevel==="measured");
    const auxiliaryValues=new Set(recorded.map(f=>String(f.value).trim().toLowerCase())
      .filter(value=>!["","unknown","n/a"].includes(value)));
    const state=context.conflicts.includes(attribute)||!supporting(attribute)&&auxiliaryValues.size>1?"conflicting":
      context.known.includes(attribute)||context.partial.includes(attribute)||!supporting(attribute)&&auxiliaryValues.size===1
      ?trusted?"verified":"recorded":input.length&&!recorded.length?"estimated":"unknown";
    const sources=[...new Map(input.filter(f=>f.source.sourceId).map(f=>[f.source.sourceId,f.source])).values()];
    return {attribute,state,values:[...new Set(input.map(f=>f.value!))],
      sourceIds:sources.map(s=>s.sourceId).sort(),...(sources.length?{provenance:sources.map(s=>({
        sourceId:s.sourceId,collectedAt:s.collectedAt??null,updatedAt:s.lastUpdatedAt??null,observedAt:s.observedAt??null,
        method:s.verificationMethod}))}:{})};
  }) satisfies RiskSegment["accessibilityEvidence"];
  const risk=facts.filter(f=>f.source.evidenceLevel!=="inferred").map(f=>{
    const value=String(f.value).toLowerCase();
    if(f.attribute==="steps"&&/^(true|yes)$/.test(value))return 1;
    if(f.attribute==="step_count"&&Number(value)>0)return 1;
    if(f.attribute==="kerb"&&limits.maxKerbMeters!==undefined){
      const height=meterValue(f.value,f.unit);
      if(height!==null&&limits.maxKerbMeters>0)return .75*Math.min(1,height/limits.maxKerbMeters);
    }
    if(f.attribute==="barrier"&&!/^(no|false|unknown|null)$/.test(value))return .55;
    if(f.attribute==="kerb"&&/^(raised|regular)$/.test(value))return .75;
    if(f.attribute==="smoothness"&&/^(bad|very_bad|horrible|very_horrible|impassable)$/.test(value))return .75;
    if(f.attribute==="surface"&&/^(sand|mud|gravel|cobblestone|unpaved)$/.test(value))return .45;
    if(f.attribute==="slope"&&limits.maxSlope&&typeof f.value!=="boolean"){
      const percent=slopePercent(f.value);
      if(percent!==null)return .6*Math.min(1,percent/limits.maxSlope);
    }
    if(f.attribute==="width"&&limits.minWidthMeters){
      const width=meterValue(f.value,f.unit);
      if(width&&context.known.includes("width"))return .5*Math.min(1,limits.minWidthMeters/width);
    }
    return 0;
  });
  const critical=kind==="crossing"||kind==="entrance"||kind==="elevator";
  const unknown=[...new Set<string>([...context.missing,...context.conflicts,...context.partial,...(passage?.unresolved??[]),
    ...(kind==="crossing"?["two_sided_kerb"]:[])])].sort();
  const core=evidence.filter(x=>supporting(x.attribute));
  const quality=core.reduce((n,x)=>n+(x.state==="verified"?1:x.state==="recorded"
    ?context.partial.includes(x.attribute)?.25:.65:0),0)/Math.max(1,core.length);
  const dates=facts.flatMap(f=>f.source.observedAt?[f.source.observedAt]:[]).sort();
  return {segmentId,position,length,kind,accessibilityEvidence:evidence,knownRisk:Math.max(0,...risk),
    unknownRiskIndicators:unknown,evidenceQuality:quality,
    source:[...new Set(evidence.flatMap(x=>x.sourceIds))].sort(),lastObservedAt:dates.at(-1)??null,
    criticalConnection:critical,userConstraintCompatibility:passage?.failed.length||additionalFailedChecks.length?
      "failed":!passage||unknown.length?"unknown":"recorded",
    ...(additionalFailedChecks.length?{additionalFailedChecks}:{})};
}
