import {prepareRouting} from "../app/routing.ts";
import {assessWheelchair} from "../app/wheelchair.ts";
import {externalWalkingCandidate} from "./phase6_external.mjs";

export const separation = (a,b) => {
  const rad=Math.PI/180, dy=(b[1]-a[1])*rad, dx=(b[0]-a[0])*rad;
  const h=Math.sin(dy/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dx/2)**2;
  return 12742017.6*Math.asin(Math.sqrt(Math.min(1,h)));
};
const blockedValues=new Set(["no","private","customers","destination","delivery","permit","use_sidepath"]);
export const prohibited=tags=>blockedValues.has(tags?.foot??tags?.access)||tags?.locked==="yes"||
  Boolean(tags?.["foot:conditional"]||tags?.["access:conditional"]);
const blockedAccess=new Set(["prohibited","restricted","conditional_review"]);

export function validateParameters(params) {
  for (const key of ["alpha","beta","gamma","delta","snapRadiusMeters","entrancePreferenceWeight"]) {
    if (key==="delta"&&params[key]===null) continue;
    if (!Number.isFinite(params[key])||params[key]<0) throw new RangeError("Invalid "+key);
  }
  if (!Number.isSafeInteger(params.maxSnapCandidates)||params.maxSnapCandidates<1)
    throw new RangeError("Invalid maxSnapCandidates");
  return params;
}

export function routeCost(distance,{u,m,x},{alpha,beta,gamma}) {
  if (![distance,alpha,beta,gamma].every(v=>Number.isFinite(v)&&v>=0)||
      ![u,m,x].every(v=>Number.isFinite(v)&&v>=0&&v<=1)) throw new RangeError("Invalid route cost inputs");
  return distance*(1+alpha*u+beta*m+gamma*x);
}

export function resolveEntrances(candidates,known,params) {
  const ranked=candidates.filter(e=>e.source&&known.has(e.id)&&e.distance>=0&&
    e.distance<=params.snapRadiusMeters&&Number.isFinite(e.priority))
    .sort((a,b)=>(b.priority-a.priority)*params.entrancePreferenceWeight+
      (a.distance-b.distance)/Math.max(1,params.snapRadiusMeters)||a.id.localeCompare(b.id));
  const seen=new Set();
  return ranked.filter(e=>!seen.has(e.id)&&seen.add(e.id)).slice(0,params.maxSnapCandidates);
}

export function auditTier2(nodes,core,ways) {
  const known = new Set(core.map(e=>e.id));
  const scope=new Set(["footway","path","pedestrian","residential","service","living_street","unclassified",
    "tertiary","secondary","primary","track","cycleway"]);
  const occupied=new Map(core.flatMap(e=>[[e.from,nodes.get(e.from)],[e.to,nodes.get(e.to)]]));
  const additions=[], reasons={};
  for (const w of ways) {
    const t=w.tags??{};
    for(let i=0;i+1<w.nodes.length;i++){
      const id=w.id+":"+i;
      if(known.has(id))continue;
      const from=String(w.nodes[i]),to=String(w.nodes[i+1]);
      const a=occupied.get(from),b=occupied.get(to);
      let reason;
      if(prohibited(t)||prohibited(a?.tags)||prohibited(b?.tags)) reason="restricted";
      else if(t.area==="yes"||!scope.has(t.highway)||t.indoor==="yes") reason="outside_scope";
      else if(!["yes","designated","official"].includes(t.foot)) reason="no_explicit_foot_permission";
      else if(!a||!b||from===to) reason="missing_shared_endpoints";
      else if(["layer","level","bridge","tunnel"].some(k=>t[k]&&t[k]!=="0"&&t[k]!=="no"))
        reason="requires_level_review";
      else if(![a,b].every((n,j)=>n.position[0]===w.geometry?.[i+j]?.lon&&n.position[1]===w.geometry?.[i+j]?.lat))
        reason="coordinate_mismatch";
      else {
        const distance=separation(a.position,b.position);
        if(distance>0) additions.push({id,from,to,way:String(w.id),distance,highway:t.highway,
          type:"footway",access:t.foot,walkingAdmission:"permitted",tags:t,
          wheelchair:t.wheelchair==="yes"?true:t.wheelchair==="no"?false:null,slope:null,
          status:"unverified",source:"sinchon_osm_expanded.json",tier:2});
        else reason="zero_length";
      }
      if(reason) reasons[reason]=(reasons[reason]??0)+1;
    }
  }
  return {additions,reasons};
}

function burden(edge) {
  const value=edge.slope??edge.tags.incline;
  const percent=typeof value==="number"?Math.abs(value):
    typeof value==="string"&&/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%$/.test(value)?Math.abs(parseFloat(value)):null;
  const surface=edge.tags.smoothness;
  if(["bad","very_bad","horrible","very_horrible","impassable"].includes(surface)) return 1;
  if(edge.highway==="steps") return 1;
  return percent===null?null:Math.min(1,percent/12);
}

export function createRoutingModel(nodes, edges, profile="wheelchair", checkedComponents=true) {
  const safe=edges.filter(e=>e.walkingAdmission==="permitted"&&!blockedAccess.has(e.access)&&
    !prohibited(e.tags)&&!prohibited(nodes.get(e.from)?.tags)&&!prohibited(nodes.get(e.to)?.tags)&&
    e.status!=="rejected");
  const graph={edges:safe,points:[...nodes.values()].map(p=>({...p,kind:"node"}))};
  const options=profile==="walk"?{}:profile==="no_steps"?{allowSteps:false}:
    {wheelchair:true,wheelchairMode:profile==="verified"?"verified":"balanced"};
  const router=prepareRouting(graph,options);
  const known=new Set(nodes.keys());
  const parts=new Map(safe.map((e,index)=>{
    const accessibility=assessWheelchair(e,[nodes.get(e.from)?.tags??{},nodes.get(e.to)?.tags??{}]);
    const x=burden(e);
    return [e.id,{index,edge:e,accessibility,u:accessibility.score??1,m:0,x}];
  }));
  const costCache=new Map();
  const shortestCache=new Map();
  const endpointCache=new Map();
  function endpoints(row,params) {
    const key=JSON.stringify([row.from,row.to,row.fromEntrances,row.toEntrances,
      params.snapRadiusMeters,params.maxSnapCandidates,params.entrancePreferenceWeight]);
    if(endpointCache.has(key))return endpointCache.get(key);
    const side = name => resolveEntrances(row[name+"Entrances"]??
      (row[name]?[{id:row[name],source:"exact OSM ID",priority:1,distance:0}]:[]),known,params).map(e=>e.id);
    const pair=[side("from"),side("to")];
    endpointCache.set(key,pair);
    return pair;
  }
  function costs(params) {
    const key=[params.alpha,params.beta,params.gamma].join(",");
    if(!costCache.has(key)){
      const values=new Float64Array(parts.size);
      for (const p of parts.values())values[p.index]=routeCost(p.edge.distance,{u:p.u,m:p.m,x:p.x??0},params);
      costCache.set(key,({edge})=>values[parts.get(edge.id).index]);
    }
    return costCache.get(key);
  }
  function metrics(route,weighted) {
    const accum={unknown:0,u:0,m:0,x:0,xMissing:0,cost:0, violations:{access:0,stairs:0,wheelchair:0,unsupported:0}};
    const sources=new Set();
    for(const segment of route.segments){
      const p=parts.get(segment.id);
      if(!p){accum.violations.unsupported++;continue;}
      const d=segment.distance;
      sources.add(p.edge.source);
      accum.cost+=weighted({edge:p.edge});
      accum.u+=d*p.u;accum.m+=d*p.m;accum.x+=d*(p.x??0);accum.xMissing+=p.x===null?d:0;
      if(p.accessibility.state==="unknown")accum.unknown+=d;
      if(prohibited(p.edge.tags)||blockedAccess.has(p.edge.access))accum.violations.access++;
      if(profile!=="walk"&&segment.type==="steps")accum.violations.stairs++;
      if(["wheelchair","verified"].includes(profile)&&p.accessibility.state==="verified_inaccessible")
        accum.violations.wheelchair++;
    }
    return {distance:route.distance,nodes:route.nodes,edgeIds:route.segments.map(x=>x.id),
      unknownRatio:accum.unknown/route.distance,u:accum.u/route.distance,m:accum.m/route.distance,
      x:accum.x/route.distance,xMissingRatio:accum.xMissing/route.distance,cost:accum.cost,
      topology:"shared_osm_node_ids",walkingAdmission:"permitted_by_evidence",
      sources:[...sources].sort(),fieldVerified:false,violations:accum.violations};
  }
  function compute(row,params,{details=false,aStar=false}={}) {
    const started=performance.now();
    const [from,to]=endpoints(row,params);
    const failure=reason=>({reason,ms:performance.now()-started,from,to});
    if(!from.length||!to.length)return failure("endpoint");
    if(from.length===1&&to.length===1&&from[0]===to[0])return failure("same");
    if(checkedComponents&&!from.some(a=>to.some(b=>nodes.get(a).component===nodes.get(b).component)))
      return failure("disconnected");
    const key=JSON.stringify([from,to]);
    if(!shortestCache.has(key))shortestCache.set(key,router.route(from,to));
    const shortest=shortestCache.get(key);
    if(!shortest) return failure("constraints_or_direction");
    const limit=params.delta===null?Infinity:shortest.distance*(1+params.delta)+1e-8;
    const weighted=costs(params);
    const route=params.alpha||params.beta||params.gamma?router.route(from,to,limit,weighted,aStar):shortest;
    if(!route)return failure("distance");
    const result=metrics(route,weighted);
    const ms=performance.now()-started;
    if(result.distance>limit||Object.values(result.violations).some(Boolean))throw new Error("Invalid route in "+row.id);
    return {...result,from,to,ms,detour:result.distance/shortest.distance,
      ...(details?{shortest:metrics(shortest,weighted),uncertaintyMinimum:metrics(
        router.route(from,to,limit,({edge})=>edge.distance*parts.get(edge.id).u)??shortest,weighted)}:{})};
  }
  function partial(row,params) {
    const [from,to]=endpoints(row,params);
    return {origin:row.toPosition?router.partial(from,row.toPosition)?.nodes??null:null,
      destination:row.fromPosition?router.partial(to,row.fromPosition,true)?.nodes??null:null};
  }
  return {compute,partial,parts,edgeCount:safe.length};
}

export async function stagedRoute(row, params, models, provider, diagnostics=[]) {
  const local=models.core.compute(row,params,{details:true});
  if(!local.reason)return {tier:1,local};
  const expanded=models.expanded===models.core?local:models.expanded.compute(row,params,{details:true});
  if(!expanded.reason)return {tier:2,local:expanded,coreFailure:local.reason};
  // External candidates remain outside both the local graph and its metrics.
  const external=await externalWalkingCandidate(row.fromPosition,row.toPosition,provider);
  const near=diagnostics.filter(f=>{
    const g=f.geometry;
    const points=g?.type==="Point"?[g.coordinates]:g?.type==="LineString"?g.coordinates:[];
    return f.properties.status==="candidate_connection"&&points.some(p=>
      [row.fromPosition,row.toPosition].some(place=>place&&separation(place,p)<=params.snapRadiusMeters));
  }).slice(0,20).map(f=>({id:f.id,reason:f.properties.reason,status:f.properties.status}));
  return {tier:external?3:4,external:external??null,reason:expanded.reason,
    partial:models.expanded.partial(row,params),reviewCandidates:near};
}
