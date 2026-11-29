import type { ExternalValidatedSegment, ValidatedExternalRoute } from "./external-validation.ts";
import type { Edge, Point } from "./network.ts";

export type EvidenceSource = {
  sourceId:string; sourceType:"osm"|"official"|"field"|"photo"|"provider"; sourceUrl?:string;
  observedAt?:string|null; collectedAt?:string|null; lastUpdatedAt?:string|null;
  evidenceLevel:"documented"|"measured"|"reported"|"inferred"; verificationMethod:string;
};
export type Attribute = "slope"|"kerb"|"width"|"surface"|"smoothness"|"crossing"|"entrance"|"steps"|
  "ramp"|"barrier"|"elevator"|"wheelchair"|"admission"|"step_count"|"tactile_paving"|"elevator_operation";
export type Observation = {
  attribute:Attribute; value:string|number|boolean|null; unit?:string; source:EvidenceSource;
};
export type SegmentKind = "ordinary"|"crossing"|"entrance"|"steps"|"elevator";
const base:Attribute[]=["slope","width","surface","smoothness","steps","barrier","wheelchair","admission"];
const applicable:Record<SegmentKind,Attribute[]> = {
  ordinary:base, crossing:[...base,"kerb","crossing"], entrance:[...base,"kerb","entrance","ramp"],
  steps:["steps","width","surface","barrier","admission"], elevator:["width","entrance","barrier","elevator","wheelchair","admission"],
};

export function meterValue(value:Observation["value"],unit?:string):number|null {
  if(value==null||typeof value==="boolean")return null;
  const match=/^(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|m)?$/i.exec(String(value).trim());
  if(!match)return null;
  const units=(match[2]??unit??"m").toLowerCase();
  const factors:Record<string,number>={m:1,cm:.01,mm:.001};
  const result=Number(match[1])*factors[units];
  return Number.isFinite(result)?Number(result.toFixed(8)):null;
}
const knownKerb=new Set(["flush","lowered","raised","rolled","regular","no"]);
const knownBool=new Set(["yes","no","true","false"]);
const unknownValues=new Set(["","unknown","undefined","n/a","unclassified","null"]);
function normalized(fact:Observation) {
  const {attribute,value,unit}=fact;
  if(value===null)return null;
  const text=String(value).trim().toLowerCase();
  if(unknownValues.has(text))return null;
  if(attribute==="kerb"||attribute==="width"){
    const m=meterValue(value,unit);
    if(m!==null)return {key:"m:"+m,partial:false,category:false};
    if(attribute==="kerb"&&knownKerb.has(text))return {key:text,partial:true,category:true};
    return null;
  }
  if(attribute==="slope"){
    const number=/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|°)?$/.test(text);
    const range=/^[+-]?\d+(?:\.\d+)?\.\.[+-]?\d+(?:\.\d+)?%$/.test(text);
    if(!number&&!range)return null;
    const degrees=text.endsWith("°");
    const v=Number.parseFloat(text);
    if(degrees&&Math.abs(v)>=90)return null;
    const percent=degrees?Math.tan(v*Math.PI/180)*100:v;
    return {key:range?text:"pct:"+Number(percent.toFixed(6)),partial:range,category:false};
  }
  return {key:knownBool.has(text)?(["yes","true"].includes(text)?"yes":"no"):text,partial:false,category:false};
}

export function contextualUncertainty(kind:SegmentKind,facts:Observation[],weights:Partial<Record<Attribute,number>>={}) {
  if(Object.values(weights).some(w=>w===undefined||!Number.isFinite(w)||w<0))
    throw new RangeError("Invalid accessibility uncertainty weight");
  const missing:Attribute[]=[],conflicts:Attribute[]=[],known:Attribute[]=[],partial:Attribute[]=[];
  let total=0,lack=0;
  for(const attribute of applicable[kind]){
    const weight=weights[attribute]??1;
    if(!weight)continue;
    total+=weight;
    const available=facts.filter(f=>f.attribute===attribute&&f.source.evidenceLevel!=="inferred")
      .map(normalized).filter(x=>x!==null);
    if(!available.length){missing.push(attribute);lack+=weight;continue;}
    const reliable=available.filter(v=>!v.category);
    // A kerb height and a kerb category are complementary. Contradictory values within either family remain unresolved.
    const categories=available.filter(v=>v.category);
    if(new Set(reliable.map(v=>v.key)).size>1||new Set(categories.map(v=>v.key)).size>1){
      conflicts.push(attribute);lack+=weight;continue;
    }
    if(!(reliable.length?reliable:available).some(v=>!v.partial)){partial.push(attribute);lack+=weight*.5;continue;}
    known.push(attribute);
  }
  return {score:total?lack/total:1,status:known.length||partial.length?"observed" as const:"unknown" as const,
    missing,conflicts,known,partial};
}

export function kindForExternal(segment:ExternalValidatedSegment):SegmentKind {
  if(segment.evidence.steps===true)return "steps";
  if(segment.evidence.entrance===true)return "entrance";
  if(segment.evidence.crossing===true)return "crossing";
  return "ordinary";
}

export function externalObservations(item:ValidatedExternalRoute, segment:ExternalValidatedSegment):Observation[] {
  const {route}=item;
  const provider:EvidenceSource={sourceId:route.routeId,sourceType:"provider",collectedAt:route.sourceTimestamp,
    evidenceLevel:"reported",verificationMethod:"provider_segment_observation"};
  const local:EvidenceSource={sourceId:segment.localWayIds.map(id=>"osm:way:"+id).join(","),
    sourceType:"osm",evidenceLevel:"documented",verificationMethod:"way_id_and_geometry_match"};
  const e=segment.evidence,p=segment.providerEvidence;
  const attrs:[Attribute,string|number|boolean|null|undefined,string|number|boolean|null|undefined][]=[
    ["slope",e.incline,p?.incline],["kerb",e.kerb,p?.kerb],["width",e.widthMeters,p?.widthMeters],
    ["surface",e.surface,p?.surface],["smoothness",e.smoothness,p?.smoothness],["steps",e.steps,p?.steps],
    ["crossing",e.crossing,p?.wayType==="crossing"?true:null],["entrance",e.entrance,null],
    ["admission",e.access,p?.access],
    ["wheelchair",segment.wheelchairStatus==="verified_local_tags"?"yes":
      segment.wheelchairStatus==="explicitly_blocked"?"no":null,null],
  ];
  return attrs.flatMap(([attribute,a,b])=>{
    const out:Observation[]=[];
    if(b!==null&&b!==undefined)out.push({attribute,value:b,source:provider});
    if(a!==null&&a!==undefined&&segment.alignment==="osm_way"&&(b==null||a!==b))
      out.push({attribute,value:a,source:local});
    if(a!==null&&a!==undefined&&b==null&&segment.alignment!=="osm_way"&&attribute==="steps"&&a===true)
      out.push({attribute,value:a,source:provider});
    return out;
  });
}

export function assessExternalContext(item:ValidatedExternalRoute,params={alpha:1,beta:0,gamma:0}) {
  if(![params.alpha,params.beta,params.gamma].every(w=>Number.isFinite(w)&&w>=0))
    throw new RangeError("Invalid route cost weights");
  const segments=item.segments.map(s=>{
    const kind=kindForExternal(s),evaluation=contextualUncertainty(kind,externalObservations(item,s));
    return {geometry:s.geometry,distance:s.distanceMeters,kind,...evaluation};
  });
  const summary=summarizeEvidence(segments);
  return {...summary,unknownRatio:item.unknownRatio,segments,
    cost:item.eligible ? item.route.distanceMeters*(1+params.alpha*summary.score+params.beta*item.costBasis.m+params.gamma*item.costBasis.x):Infinity};
}

function summarizeEvidence(segments:{distance:number;score:number;missing:Attribute[];conflicts:Attribute[];partial:Attribute[]}[]) {
  const distance=segments.reduce((n,s)=>n+s.distance,0);
  const score=distance?segments.reduce((n,s)=>n+s.score*s.distance,0)/distance:1;
  const missingDistances=new Map<Attribute,number>();
  const conflicts=new Set<Attribute>();
  for(const s of segments){
    for(const attribute of [...s.missing,...s.conflicts,...s.partial])
      missingDistances.set(attribute,(missingDistances.get(attribute)??0)+s.distance);
    for(const attribute of s.conflicts)conflicts.add(attribute);
  }
  const missing=[...missingDistances].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([key])=>key);
  const whollyUnknown=segments.filter(s=>s.score===1).reduce((n,s)=>n+s.distance,0);
  return {score,missing,conflicts:[...conflicts],unrecordedRatio:distance?whollyUnknown/distance:1};
}

export function assessLocalContext(route:{distance?:number;segments?:readonly {id:string}[];edgeIds?:string[]},
  edges:ReadonlyMap<string,Edge>,nodes?:ReadonlyMap<string,Point|{tags?:Point["tags"]}>) {
  const ids=route.edgeIds??route.segments?.map(segment=>segment.id)??[];
  const segments=ids.flatMap(id=>{
    const edge=edges.get(id);
    if(!edge)return [];
    const tags=edge.tags;
    const source:EvidenceSource={sourceId:"osm:way:"+edge.id.split(":")[0],sourceType:"osm",
      collectedAt:edge.snapshotAt,evidenceLevel:"documented",verificationMethod:"osm_shared_way"};
    const observations: [Attribute,Observation["value"]|undefined][]=[
      ["slope",edge.slope??tags.incline],["width",tags["width:effective"]??tags.width],["surface",tags.surface],
      ["smoothness",tags.smoothness],["steps",edge.highway==="steps"?true:tags.steps],
      ["barrier",tags.barrier],["wheelchair",edge.wheelchair],["admission",tags.foot??tags.access],
      ["kerb",tags["kerb:height"]??tags.kerb],["crossing",tags.crossing],["ramp",tags["ramp:wheelchair"]??tags.ramp],
      ["elevator",edge.highway==="elevator"?true:undefined],
      ["step_count",tags.step_count],["tactile_paving",tags.tactile_paving],
      ["elevator_operation",edge.highway==="elevator"?tags.operational_status??tags["service:status"]:undefined],
    ];
    const nodeTags=[nodes?.get(edge.from)?.tags,nodes?.get(edge.to)?.tags];
    const entrance=nodeTags.some(t=>t?.entrance&&t.entrance!=="no"||t?.railway==="subway_entrance");
    const crossing=tags.footway==="crossing"||Boolean(tags.crossing&&tags.crossing!=="no");
    if(entrance)observations.push(["entrance",true]);
    if(crossing&&!tags.crossing)observations.push(["crossing",true]);
    const kind:SegmentKind=edge.highway==="steps"?"steps":edge.highway==="elevator"?"elevator":
      entrance?"entrance":crossing?"crossing":"ordinary";
    const facts=observations.flatMap(([attribute,value]):Observation[]=>value===null||value===undefined?[]:[{attribute,value,source}]);
    [edge.from,edge.to].forEach((nodeId,i)=>{
      const tag=nodeTags[i];
      if(!tag)return;
      for(const [attribute,value] of [["kerb",tag["kerb:height"]??tag.kerb],["width",tag.width],
        ["barrier",tag.barrier],["ramp",tag["ramp:wheelchair"]??tag.ramp]] as const){
        if(value!==undefined)facts.push({attribute,value,source:{...source,sourceId:"osm:node:"+nodeId}});
      }
    });
    return [{edgeId:id,kind,distance:edge.distance,...contextualUncertainty(kind,facts),facts}];
  });
  return {...summarizeEvidence(segments),segments};
}

