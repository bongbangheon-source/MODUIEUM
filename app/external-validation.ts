import type { ExternalRoute, ExternalSegmentEvidence } from "./external-providers.ts";
import type { Network, Position, Tags, Edge } from "./network.ts";
import { checkPassage, factsFromEdge, type PassageFacts } from "./route-accessibility.ts";
import { assessWheelchair } from "./wheelchair.ts";

type Graph = Pick<Network, "points" | "edges">;
type Comparison = "consistent" | "conflicting" | "local_data_missing" | "external_data_missing" | "unverifiable";
type Alignment = "osm_way" | "coincident" | "near_only" | "unmatched";
type LocalSegment = {from:Position; to:Position; edge:Edge; wayId:string; nodeTags:Tags[]};
type Line = {from:Position; to:Position};
type LocalIndex = ReturnType<typeof createExternalGraphIndex>;
type LastMeter = {
  userRequestedPoint:Position;
  providerSnappedPoint:Position | null;
  verifiedEntrancePoint:Position | null;
  lastMeterConnectionStatus:"verified" | "unknown" | "mismatch";
};
export type ExternalValidationOptions = {
  verifiedOrigin?:Position;
  verifiedDestination?:Position;
  avoidSteps?:boolean;
  wheelchair?:boolean;
  requireVerifiedWheelchair?:boolean;
  maxSlope?:number;
  maxDistance?:number;
  personalized?:boolean; maxKerbMeters?:number; minWidthMeters?:number;
  isClosed?:(tags:Tags)=>boolean;
};
export type ExternalValidatedSegment = {
  geometry:[Position,Position];
  geometryIndex:number;
  distanceMeters:number;
  comparison:Comparison;
  alignment:Alignment;
  source:string;
  localEdgeIds:string[];
  localWayIds:string[];
  evidence:{
    steps:boolean|null;
    incline:string|null;
    surface:string|null;
    smoothness:string|null;
    kerb:string|null;
    widthMeters:number|null;
    access:string|null;
    crossing:boolean|null;
    entrance:boolean|null;
  };
  providerEvidence:ExternalSegmentEvidence|null;
  u:number;
  m:number;
  x:number|null;
  passage?:ReturnType<typeof checkPassage>;
  wheelchairStatus:"unknown" | "verified_local_tags" | "explicitly_blocked";
};
export type ExternalMissingSegment = {
  geometry:Position[];
  startIndex:number;
  endIndex:number;
  distanceMeters:number;
  nearbyOsmWayIds:string[];
  status:"investigation_candidate";
};
export type ValidatedExternalRoute = {
  route:ExternalRoute;
  eligible:boolean;
  reasons:string[];
  warnings:string[];
  lastMeter:{origin:LastMeter; destination:LastMeter};
  segments:ExternalValidatedSegment[];
  missingSegments:ExternalMissingSegment[];
  unknownRatio:number;
  geometryLengthMeters:number;
  wheelchairStatus:ExternalValidatedSegment["wheelchairStatus"];
  costBasis:{u:number; m:number; x:number; xUnknownRatio:number};
};

const radians = Math.PI / 180;
const cellDegrees = .00025;
const unallowed = new Set(["no","private","restricted","prohibited","conditional_review",
  "customers","destination","delivery","permit","use_sidepath"]);
const denied = (value:string|null|undefined) =>
  value?.split(";").some(part=>unallowed.has(part.trim().toLowerCase())) ?? false;
const usable = (value:string|null|undefined) =>
  value && !["unknown","undefined","n/a"].includes(value.trim().toLowerCase()) ? value : null;
const isPosition = (value:unknown):value is Position =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) &&
  Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
export function externalDistance(a:Position,b:Position) {
  const lat = (b[1] - a[1]) * radians, lon = (b[0] - a[0]) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin(lon / 2) ** 2;
  return 12742017.6 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}
const at = (from:Position, to:Position, fraction:number):Position =>
  [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];

function lineGrid<T extends Line>(lines:T[]) {
  const grid = new Map<string,T[]>();
  const oversized:T[] = [];
  for (const line of lines) {
    const minX = Math.floor(Math.min(line.from[0],line.to[0]) / cellDegrees);
    const maxX = Math.floor(Math.max(line.from[0],line.to[0]) / cellDegrees);
    const minY = Math.floor(Math.min(line.from[1],line.to[1]) / cellDegrees);
    const maxY = Math.floor(Math.max(line.from[1],line.to[1]) / cellDegrees);
    if ((maxX-minX+1)*(maxY-minY+1) > 256) { oversized.push(line); continue; }
    for (let x=minX; x<=maxX; x++) for (let y=minY; y<=maxY; y++) {
      const cell = x+","+y;
      const existing = grid.get(cell);
      if (existing) existing.push(line);
      else grid.set(cell,[line]);
    }
  }
  return (point:Position, radius:number) => {
    const latCellRadius = Math.ceil(radius / 111195 / cellDegrees);
    const lonCellRadius = Math.ceil(radius / 111195 / cellDegrees / Math.max(.005, Math.cos(point[1] * radians)));
    const gx = Math.floor(point[0] / cellDegrees), gy = Math.floor(point[1] / cellDegrees);
    const result = new Set(oversized);
    for (let x=gx-lonCellRadius; x<=gx+lonCellRadius; x++)
      for (let y=gy-latCellRadius; y<=gy+latCellRadius; y++)
        for (const line of grid.get(x+","+y) ?? []) result.add(line);
    return result;
  };
}

export function createExternalGraphIndex(graph:Graph) {
  const points = new Map(graph.points.map(point=>[point.id,point]));
  const segments = graph.edges.flatMap((edge):LocalSegment[]=>{
    const from = points.get(edge.from), to = points.get(edge.to);
    if (!from || !to || !isPosition(from.position) || !isPosition(to.position)) return [];
    const wayId = /^(\d+)(?::|$)/.exec(edge.id)?.[1] ?? "";
    return [{from:from.position,to:to.position,edge,wayId,nodeTags:[from.tags ?? {},to.tags ?? {}]}];
  });
  return { nearby:lineGrid(segments) };
}

function localMetric(point:Position, latitude:number):Position {
  return [point[0] * 111195 * Math.cos(latitude * radians), point[1] * 111195];
}
function project(point:Position, line:Line) {
  const [px,py] = localMetric(point,point[1]);
  const [ax,ay] = localMetric(line.from,point[1]), [bx,by] = localMetric(line.to,point[1]);
  const dx = bx-ax, dy = by-ay;
  const length = Math.hypot(dx,dy);
  const ratio = length ? ((px-ax)*dx+(py-ay)*dy) / length ** 2 : 0;
  const t = Math.max(0,Math.min(1,ratio));
  return {distance:Math.hypot(px-ax-t*dx,py-ay-t*dy),ratio,dx,dy,length};
}

function samples(line:Line, step=10) {
  const length = externalDistance(line.from,line.to);
  const n = Math.ceil(length / step);
  return Array.from({length:n},(_,index)=>({from:at(line.from,line.to,index/n),
    to:at(line.from,line.to,(index+1)/n),distanceMeters:length/n}));
}

function align<T extends Line>(line:Line, nearby:(p:Position,r:number)=>Set<T>, radius:number) {
  const middle = at(line.from,line.to,.5);
  const heading = project(middle,line);
  if (!heading.length) return [];
  return [...nearby(middle,radius)].flatMap(other=>{
    const anchor = project(middle,other);
    if (!anchor.length || anchor.ratio < 0 || anchor.ratio > 1 || anchor.distance > radius) return [];
    const dot = (heading.dx*anchor.dx+heading.dy*anchor.dy) / (heading.length*anchor.length);
    return Math.abs(dot) < .9 ? [] : [{other,offset:anchor.distance,dot}];
  }).sort((a,b)=>a.offset-b.offset);
}

function blockedByTags(tags:Tags) {
  return denied(tags.foot ?? tags.access) || tags.locked === "yes" ||
    Boolean(tags["access:conditional"] || tags["foot:conditional"]);
}

function wrongDirection(edge:Edge, dot:number) {
  const footHighway = ["steps","footway","pedestrian","path"].includes(edge.highway);
  const tag = edge.tags["oneway:foot"] ?? (footHighway ? edge.tags.oneway : undefined);
  if (edge.tags["oneway:foot:conditional"] || (footHighway && edge.tags["oneway:conditional"])) return true;
  if (tag === undefined || ["no","false","0"].includes(tag)) return false;
  if (["yes","true","1"].includes(tag)) return dot < 0;
  return tag !== "-1" || dot > 0;
}

function snap(requested:Position, geometryPoint:Position|null, verified:Position|undefined):LastMeter {
  const known = isPosition(verified) ? verified : null;
  const separation = known && geometryPoint ? externalDistance(known,geometryPoint) : null;
  // Coordinate rounding can move an identical entrance slightly in provider encoding.
  const status = separation !== null && separation <= .25 ? "verified" :
    separation !== null && separation > 1 ? "mismatch" : "unknown";
  return {userRequestedPoint:requested,providerSnappedPoint:geometryPoint,verifiedEntrancePoint:known,
    lastMeterConnectionStatus:status};
}

function inclinePercent(value:string|null) {
  if (!value) return null;
  const number = value.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(%|°)$/);
  if (!number) return null;
  const abs = Math.abs(Number(number[1]));
  if (!Number.isFinite(abs) || (number[2] === "°" && abs >= 90)) return null;
  return number[2] === "%" ? abs : Math.tan(abs*radians)*100;
}

function inclineBounds(value:string|null) {
  const exact = inclinePercent(value);
  if (exact !== null) return {min:exact,max:exact};
  const range=value?.match(/^(\d+)% to <(\d+)%(?: decline)?$/);
  if (range) return {min:Number(range[1]),max:Number(range[2])};
  const atLeast=value?.match(/^>=(\d+)%(?: decline)?$/);
  return atLeast ? {min:Number(atLeast[1]),max:Infinity} : null;
}

function combineObservations(observations:ExternalSegmentEvidence[],index:number):ExternalSegmentEvidence|null {
  if (!observations.length) return null;
  const unique = <K extends keyof ExternalSegmentEvidence>(key:K):ExternalSegmentEvidence[K]|null => {
    const values = [...new Set(observations.map(item=>item[key]).filter(value=>value!==null))];
    return values.length === 1 ? values[0] : null;
  };
  const strongestAccess = observations.find(item=>denied(item.access))?.access;
  return {startIndex:index,endIndex:index+1,source:"provider",surface:unique("surface"),smoothness:unique("smoothness"),
    incline:unique("incline"),kerb:unique("kerb"),steps:observations.some(item=>item.steps===true) ? true : unique("steps"),
    widthMeters:unique("widthMeters"),access:strongestAccess ?? unique("access"),wayType:unique("wayType"),
    osmWayId:unique("osmWayId")};
}

function stepValue(tags:Tags,highway:string) {
  return highway === "steps" || tags.steps === "yes" || Number(tags.step_count)>0 ? true :
    tags.steps === "no" ? false : null;
}

function measureWidth(value:string|undefined) {
  const metres = value?.match(/^(\d+(?:\.\d+)?)\s*m?$/)?.[1];
  return metres ? Number(metres) : null;
}

function localFacts(item:LocalSegment):ExternalValidatedSegment["evidence"] {
  const {edge,nodeTags} = item;
  const tags = edge.tags;
  return {steps:stepValue(tags,edge.highway),
    incline:typeof edge.slope === "number" ? String(edge.slope)+"%" : usable(edge.slope) ?? usable(tags.incline),
    surface:usable(tags.surface),smoothness:usable(tags.smoothness),
    kerb:[tags,...nodeTags].map(tag=>usable(tag["kerb:height"])).find(Boolean) ??
      [tags,...nodeTags].map(tag=>usable(tag.kerb)).find(Boolean) ?? null,
    widthMeters:measureWidth(tags.width), access:usable(tags.foot) ?? usable(tags.access),
    crossing:tags.footway === "crossing" || Boolean(tags.crossing && tags.crossing !== "no") ? true : null,
    entrance:nodeTags.some(tag=>Boolean(tag.entrance && tag.entrance !== "no") || tag.railway === "subway_entrance")
      ? true : null};
}

function sourcesAgree(local:ExternalValidatedSegment["evidence"], provider:ExternalSegmentEvidence) {
  const compared = (["steps","surface","smoothness","widthMeters"] as const)
    .filter(key=>local[key] !== null && provider[key] !== null);
  const mismatches = compared.some(key=>key === "widthMeters" ?
    Math.abs((local.widthMeters ?? 0)-(provider.widthMeters ?? 0)) > .15 : local[key] !== provider[key]);
  const a = inclineBounds(local.incline), b = inclineBounds(provider.incline);
  const localDenied = denied(local.access);
  const providerDenied = denied(provider.access);
  const hasAccess = local.access !== null && provider.access !== null &&
    (localDenied || providerDenied || (["yes","designated","official","permissive"].includes(local.access) &&
      ["yes","designated","official","permissive"].includes(provider.access)));
  return {observed:compared.length > 0 || (a !== null && b !== null) || hasAccess,
    conflicting:mismatches || (a !== null && b !== null && (a.max+1 < b.min || b.max+1 < a.min)) ||
      (hasAccess && localDenied !== providerDenied)};
}

function gaps(segments:ExternalValidatedSegment[]) {
  const found:ExternalMissingSegment[] = [];
  let ongoing:ExternalMissingSegment|undefined;
  for (const segment of segments) {
    if (segment.alignment !== "unmatched" && segment.alignment !== "near_only") {
      ongoing = undefined;
      continue;
    }
    if (!ongoing) {
      ongoing = {geometry:[segment.geometry[0]],startIndex:segment.geometryIndex,
        endIndex:segment.geometryIndex+1,distanceMeters:0,nearbyOsmWayIds:[],status:"investigation_candidate"};
      found.push(ongoing);
    }
    ongoing.geometry.push(segment.geometry[1]);
    ongoing.distanceMeters += segment.distanceMeters;
    ongoing.endIndex = segment.geometryIndex+1;
    ongoing.nearbyOsmWayIds = [...new Set([...ongoing.nearbyOsmWayIds,...segment.localWayIds])];
  }
  return found;
}

export function validateExternalRoute(route:ExternalRoute, graph:Graph|LocalIndex, options:ExternalValidationOptions = {}):ValidatedExternalRoute {
  const reasons = new Set<string>(), warnings = new Set(route.warnings);
  const validCoordinates = Array.isArray(route.geometry) && route.geometry.length >= 2 &&
    route.geometry.length <= 12000 && route.geometry.every(isPosition);
  const points = validCoordinates ? route.geometry : [];
  const from = points[0] ?? null, to = points.at(-1) ?? null;
  const lastMeter = {origin:snap(route.origin,from,options.verifiedOrigin),
    destination:snap(route.destination,to,options.verifiedDestination)};
  if (Object.values(lastMeter).some(endpoint=>endpoint.lastMeterConnectionStatus !== "verified"))
    warnings.add("last_meter_unverified");
  if (!validCoordinates || !isPosition(route.origin) || !isPosition(route.destination)) reasons.add("geometry_invalid");
  if (![route.distanceMeters,route.durationSeconds].every(Number.isFinite) ||
      route.distanceMeters <= 0 || route.durationSeconds < 0) reasons.add("summary_invalid");
  if ([options.maxDistance,options.maxSlope,options.maxKerbMeters,options.minWidthMeters].some(value=>value!==undefined && (!Number.isFinite(value) || value<0)))
    reasons.add("constraints_invalid");
  if (options.maxDistance !== undefined && route.distanceMeters > options.maxDistance) reasons.add("distance_constraint");
  const legs = points.slice(1).map((point,index)=>({from:points[index],to:point,distance:externalDistance(points[index],point)}));
  const geometryLengthMeters = legs.reduce((total,leg)=>total+leg.distance,0);
  if (validCoordinates && isPosition(route.origin) && isPosition(route.destination)) {
    const originGap = externalDistance(route.origin,from!), destinationGap = externalDistance(route.destination,to!);
    const reverseGap = externalDistance(route.origin,to!)+externalDistance(route.destination,from!);
    if (originGap > 150 || destinationGap > 150 || reverseGap+5 < originGap+destinationGap)
      reasons.add("geometry_endpoints_mismatch");
    if (geometryLengthMeters <= .1 || legs.some(leg=>leg.distance > 600 || Math.abs(leg.from[0]-leg.to[0])>180))
      reasons.add("geometry_jump");
    if (Math.abs(geometryLengthMeters-route.distanceMeters) > Math.max(25,geometryLengthMeters*.25))
      reasons.add("geometry_distance_mismatch");
    const direct = externalDistance(from!,to!);
    if (geometryLengthMeters > direct*10+150 || geometryLengthMeters > 25000) reasons.add("geometry_excessive_detour");
    if (options.maxDistance !== undefined && geometryLengthMeters > options.maxDistance) reasons.add("distance_constraint");
  }
  const segments:ExternalValidatedSegment[] = [];
  const requireWheelchair = route.profile === "wheelchair" || options.wheelchair === true ||
    options.requireVerifiedWheelchair === true;
  const nearby = (reasons.size ? null : "nearby" in graph ? graph : createExternalGraphIndex(graph))?.nearby;
  const evidenceAt = new Map<number,ExternalSegmentEvidence[]>();
  if (nearby) for (const observation of route.segmentEvidence) {
    if (!Number.isInteger(observation.startIndex) || !Number.isInteger(observation.endIndex) ||
      observation.startIndex < 0 || observation.endIndex >= points.length || observation.startIndex >= observation.endIndex) {
      warnings.add("invalid_provider_segment_evidence");
      continue;
    }
    for (let index=observation.startIndex; index<observation.endIndex; index++) {
      const list = evidenceAt.get(index);
      if (list) list.push(observation);
      else evidenceAt.set(index,[observation]);
    }
  }

  if (nearby) for (const [index,leg] of legs.entries()) {
    const observations = evidenceAt.get(index) ?? [];
    const provider = combineObservations(observations,index);
    for (const piece of samples(leg)) {
      const hits = align(piece,nearby,8);
      const exact = provider?.osmWayId ? hits.find(hit=>hit.other.wayId===provider.osmWayId) : undefined;
      const coincident = hits.filter(hit=>hit.offset <= .75);
      const plausible = exact ? [exact] : coincident;
      const near = exact ? [exact] : hits;
      const alignment:Alignment = exact ? "osm_way" : coincident.length ? "coincident" : near.length ? "near_only" : "unmatched";
      const confirmed = exact ? localFacts(exact.other) : null;
      const evidence = {
        steps:observations.some(o=>o.steps===true) ? true : confirmed?.steps ?? provider?.steps ?? null,
        incline:confirmed?.incline ?? provider?.incline ?? null,
        surface:confirmed?.surface ?? provider?.surface ?? null,
        smoothness:confirmed?.smoothness ?? provider?.smoothness ?? null,
        kerb:confirmed?.kerb ?? provider?.kerb ?? null,
        widthMeters:confirmed?.widthMeters ?? provider?.widthMeters ?? null,
        access:confirmed?.access ?? provider?.access ?? null,
        crossing:confirmed?.crossing ?? (provider?.wayType === "crossing" ? true : null),
        entrance:confirmed?.entrance ?? null,
      };
      const accessDenied = denied(provider?.access) || plausible.some(({other,dot})=>
        denied(other.edge.access) || other.edge.status === "rejected" || wrongDirection(other.edge,dot) ||
        [other.edge.tags,...other.nodeTags].some(blockedByTags));
      if (accessDenied) reasons.add("pedestrian_access_restricted");
      if(options.isClosed&&plausible.some(({other})=>[other.edge.tags,...other.nodeTags].some(options.isClosed!)))
        reasons.add("operating_hours_constraint");
      const localWheelchair = plausible.map(({other})=>assessWheelchair(other.edge,other.nodeTags,options.maxSlope !== undefined,!options.personalized));
      const wheelBlocked = localWheelchair.some(item=>item.state==="verified_inaccessible");
      const hasSteps = evidence.steps === true || plausible.some(({other})=>stepValue(other.edge.tags,other.edge.highway) === true);
      if (hasSteps && (options.avoidSteps || requireWheelchair)) reasons.add("stairs_constraint");
      const knownLocal=exact?factsFromEdge(exact.other.edge,exact.other.nodeTags):undefined;
      const values=(v:PassageFacts["width"])=>Array.isArray(v)?v:[v];
      const passage=options.personalized||options.maxKerbMeters!==undefined||options.minWidthMeters!==undefined?
        checkPassage({...knownLocal,steps:hasSteps?true:evidence.steps,slope:evidence.incline,
          width:[...values(knownLocal?.width),...observations.map(o=>o.widthMeters)],
          kerb:[...values(knownLocal?.kerb),...observations.map(o=>o.kerb)],
          access:[evidence.access,...values(knownLocal?.access)],surface:evidence.surface},{
          wheelchair:requireWheelchair,avoidSteps:options.avoidSteps,maxSlope:options.maxSlope,
          maxKerbMeters:options.maxKerbMeters,minWidthMeters:options.minWidthMeters,
        }):undefined;
      for(const failed of passage?.failed??[]){
        if(failed==="access")reasons.add("pedestrian_access_restricted");
        if(failed==="kerb"||failed==="width"||failed==="elevatorOperation")reasons.add("physical_"+failed+"_constraint");
      }
      if (!hasSteps && evidence.steps === null && (options.avoidSteps || requireWheelchair)) warnings.add("stairs_unverified");
      if (wheelBlocked && requireWheelchair) reasons.add("wheelchair_constraint");
      const slopes = [evidence.incline,...observations.map(o=>o.incline)].flatMap(incline=>{
        const bounds=inclineBounds(incline);
        return bounds ? [bounds] : [];
      });
      const minimumGrade = slopes.length ? Math.max(...slopes.map(s=>s.min)) : null;
      const maxAllowedSlope = options.maxSlope;
      if (maxAllowedSlope !== undefined) {
        if (minimumGrade !== null && minimumGrade > maxAllowedSlope) reasons.add("slope_constraint");
        else if (!slopes.length || slopes.some(s=>s.max > maxAllowedSlope)) warnings.add("slope_unverified");
      }
      const agreement = confirmed && provider ? sourcesAgree(confirmed,provider) : null;
      const conflict = accessDenied || agreement?.conflicting || (wheelBlocked && route.profile === "wheelchair") ||
        (hasSteps && observations.some(o=>o.steps===false));
      const comparison:Comparison = conflict ? "conflicting" : !near.length ? "local_data_missing" :
        !exact ? "unverifiable" : agreement?.observed ? "consistent" : "external_data_missing";
      if (comparison === "conflicting") warnings.add("local_external_evidence_conflict");
      if (provider?.osmWayId && !exact) warnings.add("external_way_identity_unconfirmed");
      const wheelchairStatus = wheelBlocked || hasSteps || accessDenied ? "explicitly_blocked" :
        !conflict && exact && localWheelchair[0]?.state === "verified_accessible" ? "verified_local_tags" : "unknown";
      const x = hasSteps || ["bad","very_bad","horrible","very_horrible","impassable"].includes(evidence.smoothness ?? "")
        ? 1 : minimumGrade === null ? null : Math.min(1,minimumGrade/12);
      const missing = [evidence.steps,evidence.incline,evidence.surface,evidence.smoothness,evidence.kerb,
        evidence.widthMeters,evidence.access].filter(attribute=>attribute===null).length;
      const u = wheelchairStatus === "verified_local_tags" ? localWheelchair[0]?.score ?? .65 :
        wheelchairStatus === "explicitly_blocked" ? 1 : .65 + .35*missing/7;
      segments.push({geometry:[piece.from,piece.to],geometryIndex:index,distanceMeters:piece.distanceMeters,
        comparison,alignment,source:exact ? route.provider+" + "+exact.other.edge.source : route.provider,
        localEdgeIds:near.slice(0,6).map(hit=>hit.other.edge.id),localWayIds:[...new Set(near.slice(0,6).flatMap(hit=>
          hit.other.wayId ? [hit.other.wayId] : []))],evidence:{...evidence,steps:hasSteps?true:evidence.steps},
        providerEvidence:provider,passage,u,m:exact ? 0 : alignment === "coincident" ? .5 : 1,x,wheelchairStatus});
    }
  }
  const wheelchairStatus = segments.some(segment=>segment.wheelchairStatus==="explicitly_blocked") ? "explicitly_blocked" :
    segments.length > 0 && segments.every(segment=>segment.wheelchairStatus==="verified_local_tags") &&
    Object.values(lastMeter).every(endpoint=>endpoint.lastMeterConnectionStatus==="verified") ? "verified_local_tags" : "unknown";
  if (options.requireVerifiedWheelchair && wheelchairStatus !== "verified_local_tags")
    reasons.add("wheelchair_evidence_unverified");
  if (wheelchairStatus === "unknown") warnings.add("wheelchair_access_unverified");
  const total = segments.reduce((sum,segment)=>sum+segment.distanceMeters,0);
  const average = (take:(segment:ExternalValidatedSegment)=>number, empty:number) =>
    total ? segments.reduce((sum,segment)=>sum+segment.distanceMeters*take(segment),0)/total : empty;
  return {route,eligible:reasons.size===0,reasons:[...reasons],warnings:[...warnings],lastMeter,segments,
    missingSegments:gaps(segments),unknownRatio:average(segment=>segment.wheelchairStatus==="unknown"?1:0,1),
    geometryLengthMeters,wheelchairStatus,
    costBasis:{u:average(segment=>segment.u,1),m:average(segment=>segment.m,1),
      x:average(segment=>segment.x??0,0),xUnknownRatio:average(segment=>segment.x===null?1:0,1)}};
}

const lines = (points:Position[]) => points.slice(1).map((to,index)=>({from:points[index],to}));
function preparedGeometry(points:Position[]) {
  const segments=lines(points);
  const pieces=segments.flatMap(line=>samples(line,8));
  return {pieces,sum:pieces.reduce((total,piece)=>total+piece.distanceMeters,0),nearby:lineGrid(segments)};
}
export function createGeometryOverlap() {
  const cache=new WeakMap<Position[],ReturnType<typeof preparedGeometry>>();
  const prepare=(points:Position[])=>{
    let prepared=cache.get(points);
    if(!prepared){prepared=preparedGeometry(points);cache.set(points,prepared);}
    return prepared;
  };
  return (a:Position[],b:Position[],comparableEndpoints=true)=>{
    const first = a[0], last = a.at(-1), next = b[0], end = b.at(-1);
    if (!first || !last || !next || !end || (comparableEndpoints&&(externalDistance(first,next)>6 || externalDistance(last,end)>6))) return 0;
    const grade = ({pieces,sum}:ReturnType<typeof preparedGeometry>,{nearby}:ReturnType<typeof preparedGeometry>) => {
      if (!sum) return 0;
      let covered=0;
      for(const piece of pieces){
        const middle=at(piece.from,piece.to,.5),heading=project(middle,piece);
        if(!heading.length)continue;
        for(const other of nearby(middle,1.25)){
          const anchor=project(middle,other);
          if(!anchor.length||anchor.ratio<0||anchor.ratio>1||anchor.distance>1.25)continue;
          const dot=(heading.dx*anchor.dx+heading.dy*anchor.dy)/(heading.length*anchor.length);
          if(Math.abs(dot)<.9)continue;
          covered+=piece.distanceMeters;
          break;
        }
      }
      return covered/sum;
    };
    const source=prepare(a),target=prepare(b);
    return Math.min(grade(source,target),grade(target,source));
  };
}
export function routeGeometryOverlap(a:Position[],b:Position[],comparableEndpoints=true) {
  return createGeometryOverlap()(a,b,comparableEndpoints);
}

type ExternalCostParams = {alpha?:number; beta?:number; gamma?:number; delta?:number|null};
export function selectExternalRoutes(validated:ValidatedExternalRoute[], localGeometries:Position[][] = [],
  {alpha=1,beta=0,gamma=0,delta=null}:ExternalCostParams = {}) {
  if (![alpha,beta,gamma,...(delta===null?[]:[delta])].every(v=>Number.isFinite(v)&&v>=0))
    throw new RangeError("Invalid external route cost parameters");
  const cost = (value:ValidatedExternalRoute) => value.route.distanceMeters *
    (1+alpha*value.costBasis.u+beta*value.costBasis.m+gamma*value.costBasis.x);
  const sorted = validated.filter(value=>value.eligible)
    .sort((a,b)=>cost(a)-cost(b)||a.route.routeId.localeCompare(b.route.routeId));
  const shortestDistance = Math.min(...sorted.map(value=>value.route.distanceMeters));
  const distinct:ValidatedExternalRoute[] = [];
  const overlap=createGeometryOverlap();
  const duplicates:{routeId:string; duplicateOf:string; overlap:number}[] = [];
  const knownWayIds = (r:ValidatedExternalRoute) => new Set(r.segments.flatMap(segment=>
    segment.alignment === "osm_way" && segment.providerEvidence?.osmWayId ? [segment.providerEvidence.osmWayId] : []));
  for (const value of sorted) {
    if (delta!==null && value.route.distanceMeters > shortestDistance*(1+delta)+1e-8) continue;
    const signature = knownWayIds(value);
    const same = [
      ...localGeometries.map((geometry,index)=>({id:"local:"+index,geometry,signature:new Set<string>()})),
      ...distinct.map(other=>({id:other.route.routeId,geometry:other.route.geometry,signature:knownWayIds(other)})),
    ].find(other=>{
      if (signature.size && other.signature.size && ![...signature].some(id=>other.signature.has(id))) return false;
      return overlap(other.geometry,value.route.geometry) >= .9;
    });
    if (same) duplicates.push({routeId:value.route.routeId,duplicateOf:same.id,overlap:overlap(same.geometry,value.route.geometry)});
    else distinct.push(value);
  }
  const recommended = distinct[0] ?? null;
  const alternatives = distinct.slice(1);
  const shortest = [...distinct].sort((a,b)=>a.route.distanceMeters-b.route.distanceMeters)[0];
  const least = [...distinct].sort((a,b)=>a.costBasis.u-b.costBasis.u||a.unknownRatio-b.unknownRatio||
    a.route.distanceMeters-b.route.distanceMeters)[0];
  return {recommended,shortest:shortest && shortest!==recommended ? shortest : null,
    leastUncertain:least && least!==recommended && least!==shortest ? least : null,alternatives,duplicates};
}
