import { meterValue } from "./accessibility-evidence.ts";
import type { Edge, Tags } from "./network.ts";

export type WheelchairType = "manual" | "powered";
export type PassageLimits = {
  wheelchair?:boolean; avoidSteps?:boolean; maxSlope?:number; maxKerbMeters?:number; minWidthMeters?:number;
};
type Datum = string|number|boolean|null|undefined;
type Recorded = Datum|Datum[];
export type PassageFacts = {
  steps?:Recorded; slope?:Recorded; kerb?:Recorded; width?:Recorded; access?:Recorded;
  wheelchair?:Recorded; elevator?:boolean; elevatorOperational?:Recorded; elevatorLevels?:Recorded;
  surface?:Recorded;
};
export type CheckStatus = "met"|"failed"|"unknown"|"conflicting";
export type CheckName = "steps"|"slope"|"kerb"|"width"|"access"|"wheelchair"|"elevatorOperation"|"elevatorLevels"|"surface";

const values=(v:Recorded)=>Array.isArray(v)?v:[v];
const denied=new Set(["no","private","restricted","prohibited","conditional_review","customers","destination","delivery","permit","use_sidepath"]);
function flag(value:Datum) {
  if(typeof value==="boolean")return value;
  const input=typeof value==="string"?value.trim().toLowerCase():"";
  if(["yes","true","operating","in_service","operational"].includes(input))return true;
  if(["no","false","out_of_service","not_operational","broken","closed","disused"].includes(input))return false;
  return null;
}
function permissions(value:Datum) {
  if(typeof value!=="string")return flag(value);
  const parts=value.toLowerCase().split(";").map(x=>x.trim());
  if(parts.some(x=>denied.has(x)))return false;
  return parts.every(x=>["yes","designated","official","permissive"].includes(x))?true:null;
}
export function slopePercent(value:Datum) {
  if(typeof value==="number")return Number.isFinite(value)?Math.abs(value):null;
  if(typeof value!=="string")return null;
  const m=/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(%|°)$/.exec(value.trim());
  if(!m)return null;
  const n=Math.abs(Number(m[1]));
  return m[2]==="%"?n:n<90?Math.tan(n*Math.PI/180)*100:null;
}

export function checkPassage(facts:PassageFacts,limits:PassageLimits={}) {
  const checks:Partial<Record<CheckName,CheckStatus>>={};
  const failed:CheckName[]=[];
  function compare<T>(key:CheckName,v:Recorded,parse:(data:Datum)=>T|null,meets:(x:T)=>boolean){
    const known=values(v).flatMap(raw=>{const x=parse(raw);return x===null?[]:[x];});
    const rejects=known.some(item=>!meets(item));
    if(rejects)failed.push(key);
    checks[key]=!known.length?"unknown":new Set(known).size>1?"conflicting":rejects?"failed":"met";
  }
  compare("access",facts.access,permissions,x=>x);
  if(limits.wheelchair)compare("wheelchair",facts.wheelchair,flag,x=>x);
  if(limits.wheelchair||limits.avoidSteps)compare("steps",facts.steps,flag,x=>!x);
  if(limits.maxSlope!==undefined)compare("slope",facts.slope,slopePercent,x=>x<=limits.maxSlope!);
  if(limits.maxKerbMeters!==undefined)compare("kerb",facts.kerb,value=>meterValue(value??null),x=>x<=limits.maxKerbMeters!);
  if(limits.minWidthMeters!==undefined)compare("width",facts.width,value=>meterValue(value??null),x=>x>=limits.minWidthMeters!);
  if(facts.elevator){
    compare("elevatorOperation",facts.elevatorOperational,flag,x=>x);
    compare("elevatorLevels",facts.elevatorLevels,value=>typeof value==="string"&&
      new Set(value.split(";").filter(part=>/^-?\d+(\.\d+)?$/.test(part.trim()))).size>=2?true:null,x=>x);
  }
  if(limits.wheelchair)compare("surface",facts.surface,value=>typeof value==="string"&&
    !["","unknown","n/a"].includes(value.trim().toLowerCase())?value.trim().toLowerCase():null,()=>true);
  const unresolved=(Object.keys(checks) as CheckName[]).filter(key=>checks[key]==="unknown"||checks[key]==="conflicting");
  return {checks,failed,unresolved};
}

export function factsFromEdge(edge:Edge,nodeTags:Tags[]=[]):PassageFacts {
  const tags=edge.tags??{};
  const p=[tags,...nodeTags];
  const useWidth=["footway","path","pedestrian","steps","corridor","elevator","bridleway","sidewalk"].includes(edge.highway);
  const elevator=edge.highway==="elevator"||p.some(t=>t.highway==="elevator");
  return {steps:edge.highway==="steps"||p.some(t=>t.steps==="yes"||Number(t.step_count)>0)?true:tags.steps,
    slope:edge.slope??tags.incline,
    kerb:p.flatMap(t=>[t["kerb:height"],t["step:height"]].filter(v=>v!==undefined)),
    width:useWidth?[tags["width:effective"]??tags.width,...nodeTags.map(t=>t["width:effective"]??t["maxwidth:physical"])]:
      tags["width:effective"],
    access:[edge.access,...p.map(t=>t.locked==="yes"||t["foot:conditional"]||t["access:conditional"]?"no":t.foot??t.access)],
    wheelchair:[edge.wheelchair,...p.map(t=>t.wheelchair)],elevator,
    elevatorOperational:elevator?p.flatMap(t=>[t.operational_status,t["service:status"],
      t.disused==="yes"||t.opening_hours==="off"?"no":undefined]):undefined,
    elevatorLevels:elevator?p.map(t=>t.level):undefined,surface:tags.surface};
}

export function assessRouteEvidence(results:ReturnType<typeof checkPassage>[],options:{
  originConnected:boolean;destinationConnected:boolean;allFactsVerified:boolean;segmentDistances?:number[];
}) {
  const failed=[...new Set(results.flatMap(result=>result.failed))];
  const unresolved=[...new Set(results.flatMap(result=>result.unresolved))];
  const classification=failed.length||!options.originConnected||!options.destinationConnected?"C":
    results.length&&options.allFactsVerified&&!unresolved.length?"A":"B";
  const totalChecks=results.reduce((n,result)=>n+Object.keys(result.checks).length,0);
  const knownChecks=results.reduce((n,result)=>n+Object.values(result.checks).filter(v=>v==="met"||v==="failed").length,0);
  const distances=options.segmentDistances;
  const countable=distances?.length===results.length&&distances.every(x=>Number.isFinite(x)&&x>=0);
  const totalDistance=countable?distances.reduce((n,d)=>n+d,0):0;
  const unknownDistanceRatio=totalDistance&&distances?
    distances.reduce((n,d,index)=>n+(results[index].unresolved.length?d:0),0)/totalDistance:null;
  return {classification,failed,unresolved,totalChecks,knownChecks,unknownDistanceRatio};
}
