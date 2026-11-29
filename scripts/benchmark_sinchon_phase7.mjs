import fs from "node:fs";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {loadInputs} from "./optimize_sinchon_routing.mjs";
import {auditTier2,createRoutingModel,prohibited,routeCost,separation,validateParameters} from "./phase6_routes.mjs";

const base = new URL("../data/phase1/sinchon-expansion/", import.meta.url);
const output = new URL("phase7/",base);
const read = file => JSON.parse(fs.readFileSync(new URL(file,base),"utf8"));
const readOptional = file => fs.existsSync(new URL(file,base)) ? read(file) : null;
const mean = values => values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
const p95 = values => values.length ? [...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1] : null;
const ratio = (n,d) => d ? n/d : null;
const attempts = [
  ["ors","walk"],["ors","wheelchair"],["valhalla","walk"],["valhalla","wheelchair"],
];
const pairs = [
  ["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
  ["D","yonsei","sogang"],["E","yonsei","ewha"],
];
const servicePairs = [
  ["S01","university_to_subway","yonsei","3404915394","walk"],
  ["S02","subway_to_cafe","sinchon","13754452392","walk"],
  ["S03","subway_to_restaurant","sinchon","13318701305","walk"],
  ["S04","campus_to_commercial","yonsei","2364556158","walk"],
  ["S05","building_to_building","4631204190","12799886474","walk"],
  ["S06","within_connected_component","12799886474","13754452392","walk"],
  ["S07","different_components","3713938081","3714026824","walk"],
  ["S08","entrance_missing","4631204190","sogang","walk"],
  ["S09","stairs_avoidance","11662278289","11662278287","no_steps"],
];
const baseCsvHeader = ["id","origin","destination","provider","profile","apiAttempted","success",
  "distanceMeters","durationSeconds","elapsedMs","originConnection","destinationConnection","stairs",
  "wheelchairStatus","unknownRatio","reason","source","geometryReference"];
const osm = "https://www.openstreetmap.org";
const attribution = "© OpenStreetMap contributors";
const csvCell = x => '"'+String(x??"").replaceAll('"','""')+'"';

function write(file,data) {
  const path = new URL(file,output);
  const temporary = new URL(file+".tmp",output);
  fs.writeFileSync(temporary,data,"utf8");
  fs.renameSync(temporary,path);
}
const json = (file,data) => write(file,JSON.stringify(data,null,2)+"\n");
function csv(file,rows,headers=Object.keys(rows[0]??{})) {
  write(file,[headers.map(csvCell).join(","),...rows.map(row=>headers.map(key=>csvCell(row[key])).join(","))]
    .join("\n")+"\n");
}
function geojson(file,features) {
  json(file,{type:"FeatureCollection",attribution,features});
}
function line(id,coordinates,properties) {
  return {type:"Feature",id,geometry:{type:"LineString",coordinates},properties};
}

function places(input,raw) {
  function get(key) {
    const mark = input.prior.landmarks[key];
    if (mark) {
      const location = mark.reference;
      return {key,name:location.name,position:location.position,node:mark.node??null,
        source:location.source??(location.id?osm+"/node/"+location.id:"OSM landmark"),
        entranceEvidence:mark.node?"recorded_landmark_node":null};
    }
    const point = raw.get(key);
    const tags = point?.tags??{};
    const name = tags.name??tags.description;
    if (!point||!name||!(tags.entrance||tags.barrier==="gate"||tags.railway==="subway_entrance"))
      throw new Error("Missing explicit named entrance for service case: "+key);
    return {key,name,position:[point.lon,point.lat],node:input.nodes.has(key)?key:null,
      source:osm+"/node/"+key,entranceEvidence:"mapped_osm_entrance"};
  }
  return get;
}

function engine(input,selected) {
  const audit = auditTier2(input.nodes,input.edges,input.ways);
  const layers = new Map();
  const byId = new Map([...input.edges,...audit.additions].map(edge=>[edge.id,edge]));
  function model(layer,profile) {
    const key = layer+":"+profile;
    if (!layers.has(key)) {
      if (layer==="expanded"&&!audit.additions.length) return model("core",profile);
      layers.set(key,createRoutingModel(input.nodes,layer==="core"?input.edges:
        [...input.edges,...audit.additions],profile,layer==="core"));
    }
    return layers.get(key);
  }
  function local(row,layer,profile,details=false) {
    const result = model(layer,profile).compute(row,selected,{details});
    const route = result.reason ? null : result;
    const geometry = route?.nodes.map(id=>input.nodes.get(id).position)??null;
    const stairCount = route ? route.edgeIds.filter(id=>byId.get(id)?.highway==="steps").length : null;
    const durationSeconds = route ? Math.ceil(route.distance/(profile==="wheelchair"||profile==="verified"?1:1.3)) : null;
    const originConnection = row.from ? "verified_osm_node" : "unknown";
    const destinationConnection = row.to ? "verified_osm_node" : "unknown";
    const wheelchairStatus = profile==="verified"&&route ? "verified_local_tags" : "not_field_verified";
    if (route) assert(Object.values(route.violations).every(n=>n===0));
    return {layer,profile,success:!!route,route,reason:result.reason??null,elapsedMs:result.ms,
      geometry,durationSeconds,durationSource:route?"distance_over_estimated_walking_speed":null,
      stairCount,originConnection,destinationConnection,wheelchairStatus};
  }
  return {audit,local,model};
}

function makeRow(id,origin,destination) {
  return {id,from:origin.node,to:destination.node,fromPosition:origin.position,toPosition:destination.position};
}
const endpointConnected = route => {
  const states = [route.originConnection,route.destinationConnection];
  return states.every(state=>state==="verified"||state==="verified_osm_node");
};
function localSummary(result) {
  return {success:result.success,reason:result.reason,elapsedMs:result.elapsedMs,
    distanceMeters:result.route?.distance??null,unknownRatio:result.route?.unknownRatio??null,
    stairCount:result.stairCount,wheelchairStatus:result.wheelchairStatus,violations:result.route?.violations??null};
}
function timings(values) {
  const numbers = values.filter(x=>Number.isFinite(x)&&x>=0);
  return {n:numbers.length,meanMs:mean(numbers),p95Ms:p95(numbers)};
}
function summarizeLocal(rows) {
  const n = rows.length;
  const result = {};
  for (const key of ["core","expanded","wheelchair","verified"]) {
    const found = rows.filter(row=>row[key].success);
    result[key] = {found:found.length,n,rate:ratio(found.length,n),
      unknownDistanceRatio:mean(found.map(row=>row[key].unknownRatio)),
      timing:timings(rows.map(row=>row[key].elapsedMs))};
  }
  return result;
}

function readOd() {
  // Phase 6 writes only simple, fully quoted columns (no embedded newlines).
  const file = new URL("phase6/od_benchmark_dataset.csv",base);
  const [header,...data] = fs.readFileSync(file,"utf8").trim().split(/\r?\n/);
  const cells = line=>line.slice(1,-1).split('","').map(s=>s.replaceAll('""','"'));
  const keys = cells(header);
  const rows = data.map(line=>Object.fromEntries(cells(line).map((value,i)=>[keys[i],value])));
  assert.equal(rows.length,120);
  assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
  return rows;
}

function benchmarkOd(runtime) {
  const rows = readOd().map(row=>{return {...row,
    core:localSummary(runtime.local(row,"core","walk")),
    expanded:localSummary(runtime.local(row,"expanded","walk")),
    wheelchair:localSummary(runtime.local(row,"core","wheelchair")),
    verified:localSummary(runtime.local(row,"core","verified")),
  };});
  const test = rows.filter(row=>row.split==="test");
  assert.equal(test.length,18);
  const expected = read("phase6/final_holdout_results.json").selected;
  assert.equal(test.filter(row=>row.wheelchair.success).length,expected.found);
  return {all:summarizeLocal(rows),holdout:summarizeLocal(test),rows,
    external:{status:"not_run_public_service_quota",attempted:0,candidates:null},
    integrated:{status:"local_only_observation",note:"No external requests were sent for the 120 saved OD pairs."}};
}

function serviceBenchmark(runtime,place) {
  return servicePairs.map(([id,category,from,to,profile])=>{
    const origin = place(from),destination = place(to);
    const row = makeRow(id,origin,destination);
    const walk = runtime.local(row,"core","walk");
    const selected = profile==="walk"?walk:runtime.local(row,"core",profile);
    const wheelchair = runtime.local(row,"core","verified");
    const expanded = runtime.local(row,"expanded",profile);
    return {id,category,profile,origin:origin.name,destination:destination.name,
      originSource:origin.source,destinationSource:destination.source,
      originPosition:JSON.stringify(origin.position),destinationPosition:JSON.stringify(destination.position),
      originNode:origin.node,destinationNode:destination.node,
      originEntranceEvidence:origin.entranceEvidence,destinationEntranceEvidence:destination.entranceEvidence,
      coreFound:selected.success,expandedFound:expanded.success,ordinaryWalkFound:walk.success,
      wheelchairEvidenceFound:wheelchair.success,completeOsmEndpointConnection:selected.success&&endpointConnected(selected),
      stairsInOrdinaryWalk:walk.stairCount,unknownRatio:selected.route?.unknownRatio??null,
      distanceMeters:selected.route?.distance??null,coreReason:selected.reason,
      coreElapsedMs:selected.elapsedMs,externalAttempted:false,externalStatus:"not_run_public_service_quota"};
  });
}

function normalizedLive() {
  const supplied = readOptional("phase7/live/provider_calls.json");
  if (supplied===null) return {calls:[],status:"file_missing"};
  assert(Array.isArray(supplied));
  const pairsSeen = new Set();
  return {calls:supplied.map(record=>{
    assert(pairs.some(([id])=>id===record.id));
    assert(attempts.some(([provider,profile])=>provider===record.provider&&profile===record.profile));
    const id = [record.id,record.provider,record.profile].join("/");
    assert(!pairsSeen.has(id),"Duplicate provider call: "+id);
    pairsSeen.add(id);
    assert(Array.isArray(record.routes));
    assert(record.attempted || !record.routes.length,"Unattempted record has routes: "+id);
    assert(!record.routes.length||(record.httpStatus>=200&&record.httpStatus<300),"Non-2xx record has routes: "+id);
    return {...record,id:record.id,callId:id};
  }),status:"recorded_live_probe"};
}
const routeId = route => route.routeId??route.id;
const routeCoordinates = route => Array.isArray(route.geometry)?route.geometry:
  route.geometry?.coordinates??route.coordinates;
const routeDistance = route => route.distanceMeters??route.distanceM??route.distance;
const routeDuration = route => route.durationSeconds??route.seconds;
const endpointStatus = (result,key) => result.lastMeter[key].lastMeterConnectionStatus;

function providerCsv(rows) {
  const comparison = [];
  for (const row of rows) {
    for (const item of row.local.filter(x=>x.profile!=="verified")) {
      comparison.push({id:row.id,origin:row.origin.name,destination:row.destination.name,
        provider:item.layer,profile:item.profile,apiAttempted:false,success:item.success,
        distanceMeters:item.route?.distance??null,durationSeconds:item.durationSeconds,elapsedMs:item.elapsedMs,
        originConnection:item.originConnection,destinationConnection:item.destinationConnection,stairs:item.stairCount,
        wheelchairStatus:item.wheelchairStatus,unknownRatio:item.route?.unknownRatio??null,reason:item.reason,
        source:item.route?.sources.join("|"),geometryReference:item.success?"ae_route_results.json":null});
    }
    for (const call of row.providers) {
      const route = call.validated.find(item=>item.eligible)??call.validated[0];
      comparison.push({id:row.id,origin:row.origin.name,destination:row.destination.name,
        provider:call.provider,profile:call.profile,apiAttempted:call.attempted,success:call.validated.some(r=>r.eligible),
        distanceMeters:route?routeDistance(route.route):null,durationSeconds:route?routeDuration(route.route):null,
        elapsedMs:call.elapsedMs,originConnection:route?endpointStatus(route,"origin"):null,
        destinationConnection:route?endpointStatus(route,"destination"):null,stairs:route?externalStairs(route):null,
        wheelchairStatus:route?.wheelchairStatus,unknownRatio:route?.unknownRatio,
        reason:route?.reasons.join("|")||(route?.eligible?null:call.status),source:route?.route.attribution,
        geometryReference:route?"external_route_results.geojson":null});
    }
  }
  return comparison;
}

function externalStairs(result) {
  const states = result.segments.map(segment=>segment.evidence.steps);
  if (states.some(state=>state===true||state==="yes"||state==="present")) return "present";
  if (states.length&&states.every(state=>state===false||state==="no"||state==="absent")) return "absent";
  return "unknown";
}

function candidateCsv(rows) {
  return rows.flatMap(row=>row.providers.flatMap(call=>call.validated.map(item=>({
    id:row.id,provider:call.provider,profile:call.profile,routeId:routeId(item.route),accepted:item.eligible,
    distanceMeters:routeDistance(item.route),unknownRatio:item.unknownRatio,
    originConnection:endpointStatus(item,"origin"),destinationConnection:endpointStatus(item,"destination"),
    stairs:externalStairs(item),wheelchairStatus:item.wheelchairStatus,
    reasons:item.reasons.join("|"),warnings:item.warnings.join("|"),
  }))));
}

function routeSummaries(rows) {
  const local = rows.map(row=>row.local.find(item=>item.layer==="core"&&item.profile==="walk"));
  const integrated = rows.map((row,i)=>{
    const accepted = acceptedWalk(row);
    return {found:local[i].success||accepted.length>0,
      complete:local[i].success&&endpointConnected(local[i])||accepted.some(item=>
        ["origin","destination"].every(key=>endpointStatus(item,key)==="verified"))};
  });
  const n = rows.length;
  const raw = rows.filter(row=>row.providers.some(call=>call.routes.length));
  const candidates = rows.filter(row=>acceptedWalk(row).length);
  const confirmedOsmWheelchair = rows.filter(row=>row.local.some(route=>route.profile==="verified"&&route.success));
  const calls = rows.flatMap(row=>row.providers).filter(call=>call.attempted);
  const failures = calls.filter(call=>!call.routes.length);
  const accepted = rows.flatMap(acceptedWalk);
  const validated = rows.flatMap(row=>row.providers.flatMap(call=>call.validated));
  const allSets = rows.flatMap(row=>Object.values(row.alternativeSets));
  const duplicates = allSets.reduce((sum,set)=>sum+set.duplicates.length,0);
  return {
    cases:n,core:ratio(local.filter(route=>route.success).length,n),
    expanded:ratio(rows.filter(row=>row.local.some(route=>route.layer==="expanded"&&route.profile==="walk"&&route.success)).length,n),
    apiGeometryReturned:ratio(raw.length,n),externalAcceptedWalk:ratio(candidates.length,n),
    integratedWalk:ratio(integrated.filter(route=>route.found).length,n),
    completeOsmEndpoints:ratio(integrated.filter(route=>route.complete).length,n),
    verifiedOsmWheelchair:ratio(confirmedOsmWheelchair.length,n),
    fieldVerifiedWheelchair:0,fieldAccessibilityAccuracy:null,
    acceptedExternalUnknownRatio:mean(accepted.map(item=>item.unknownRatio)),
    returnedRouteGeometries:validated.length,
    acceptedExternalRoutes:validated.filter(item=>item.eligible).length,
    excludedExternalRoutes:validated.filter(item=>!item.eligible).length,
    externalRoutesWithUnknownEndpoint:validated.filter(item=>["origin","destination"].some(key=>
      endpointStatus(item,key)!=="verified")).length,
    suppressedDuplicateRoutes:duplicates,
    duplicateRate:ratio(duplicates,validated.filter(item=>item.eligible).length),
    exclusionReasons:Object.fromEntries([...new Set(validated.flatMap(item=>item.reasons))].map(
      reason=>[reason,validated.filter(item=>item.reasons.includes(reason)).length])),
    localWalkTiming:timings(local.map(route=>route.elapsedMs)),
    providerTiming:timings(calls.map(call=>call.elapsedMs)),
    actualNetworkCalls:calls.length,networkCallsWithNoRoute:failures.length,
    networkNoRouteRate:ratio(failures.length,calls.length),
    integratedEndToEndTiming:null,
    timingNote:"The live provider probe was measured per request. The local replay is not an end-to-end remote latency test.",
  };
}

function acceptedWalk(row) {
  return row.providers.filter(call=>call.profile==="walk").flatMap(call=>call.validated).filter(item=>item.eligible);
}
function reviewGraph(input,raw) {
  const points = new Map([...input.nodes].map(([id,point])=>[id,{...point,kind:"node"}]));
  const edges = [...input.edges];
  const existing = new Set(edges.map(edge=>edge.id));
  for (const way of input.ways) {
    if (!Array.isArray(way.geometry)||way.geometry.length!==way.nodes?.length) continue;
    const status = prohibited(way.tags);
    for (let i=0;i+1<way.nodes.length;i++) {
      const id = way.id+":"+i;
      const from = String(way.nodes[i]),to = String(way.nodes[i+1]);
      if (existing.has(id)||!(status||prohibited(raw.get(from)?.tags)||prohibited(raw.get(to)?.tags))) continue;
      const a = [way.geometry[i]?.lon,way.geometry[i]?.lat],b = [way.geometry[i+1]?.lon,way.geometry[i+1]?.lat];
      if (![...a,...b].every(Number.isFinite)) continue;
      if (!points.has(from)) points.set(from,{id:from,position:a,tags:raw.get(from)?.tags??{},kind:"node"});
      if (!points.has(to)) points.set(to,{id:to,position:b,tags:raw.get(to)?.tags??{},kind:"node"});
      edges.push({id,from,to,highway:way.tags?.highway??"unknown",access:"prohibited",
        wheelchair:null,slope:null,tags:way.tags??{},status:"rejected",
        distance:separation(a,b),source:"sinchon_osm_expanded.json (restriction evidence only)"});
    }
  }
  return {points:[...points.values()],edges,restrictedReviewSegments:edges.length-input.edges.length};
}

function evaluateAe(runtime,graph,place,live,params,geometry) {
  const {createExternalGraphIndex,validateExternalRoute,selectExternalRoutes} = geometry;
  const index = createExternalGraphIndex(graph);
  return pairs.map(([id,from,to])=>{
    const origin = place(from),destination = place(to);
    const row = makeRow(id,origin,destination);
    const local = ["core","expanded"].flatMap(layer=>["walk","wheelchair","verified"].map(profile=>
      runtime.local(row,layer,profile)));
    const providers = attempts.map(([provider,profile])=>{
      const call = live.calls.find(record=>record.id===id&&record.provider===provider&&record.profile===profile)??
        {provider,profile,status:"not_recorded",httpStatus:null,attempted:false,elapsedMs:null,routes:[]};
      const options = {verifiedOrigin:origin.node?origin.position:undefined,
        verifiedDestination:destination.node?destination.position:undefined,
        wheelchair:profile==="wheelchair",avoidSteps:profile==="wheelchair"};
      const validated = call.routes.map(route=>validateExternalRoute(route,index,options));
      return {...call,validated};
    });
    const alternativeSets = {}, roles = {};
    for (const profile of ["walk","wheelchair"]) {
      const main = local.find(item=>item.layer==="core"&&item.profile===profile);
      const scored = providers.filter(call=>call.profile===profile).flatMap(call=>call.validated);
      alternativeSets[profile] = selectExternalRoutes(scored,main.geometry?[main.geometry]:[],params);
      const external = alternativeSets[profile];
      const options = [external.recommended,...external.alternatives].filter(Boolean).map(result=>({
        id:routeId(result.route),source:result.route.provider,distance:routeDistance(result.route),
        ...result.costBasis,
      }));
      if (main.success) options.push({id:"local:"+id,source:"core",distance:main.route.distance,
        u:main.route.u,m:main.route.m,x:main.route.x});
      const cost = value=>routeCost(value.distance,value,params);
      const primary = [...options].sort((a,b)=>cost(a)-cost(b)||a.distance-b.distance)[0]??null;
      const shortest = [...options].sort((a,b)=>a.distance-b.distance)[0]??null;
      const leastUncertain = [...options].sort((a,b)=>a.u-b.u||a.distance-b.distance)[0]??null;
      roles[profile] = {recommended:primary,shortest:shortest===primary?null:shortest,
        leastUncertain:leastUncertain===primary||leastUncertain===shortest?null:leastUncertain};
    }
    return {id,origin,destination,local,providers,alternativeSets,roles,
      partial:!local[0].success?runtime.model("expanded","walk").partial(row,params):null};
  });
}

function scoreCandidates(rows,params) {
  return rows.map(row=>{
    const local = row.local.find(route=>route.layer==="core"&&route.profile==="walk"&&route.success);
    const candidates = local ? [{id:"local:"+row.id,distance:local.route.distance,unknownRatio:local.route.unknownRatio,
      u:local.route.u,m:local.route.m,x:local.route.x}] : [];
    const external = row.alternativeSets.walk;
    for (const item of [external.recommended,...external.alternatives].filter(Boolean)) {
      candidates.push({id:routeId(item.route),distance:routeDistance(item.route),unknownRatio:item.unknownRatio,
        u:item.costBasis.u,m:item.costBasis.m,x:item.costBasis.x??0});
    }
    const shortest = Math.min(...candidates.map(item=>item.distance));
    const limit = params.delta===null?Infinity:shortest*(1+params.delta);
    const ranking = candidates.filter(candidate=>candidate.distance<=limit).map(candidate=>({
      ...candidate,cost:routeCost(candidate.distance,candidate,params),
    })).sort((a,b)=>a.cost-b.cost||a.distance-b.distance||a.id.localeCompare(b.id));
    return {id:row.id,candidates:candidates.length,shortest:Number.isFinite(shortest)?shortest:null,ranking};
  });
}

function recheck(rows,params) {
  const search = read("phase6/parameter_search_space.json");
  const baseline = scoreCandidates(rows,params);
  const usableDistinct = baseline.filter(row=>row.candidates>1).length;
  const output = {params,baseline,usableDistinctCandidateCases:usableDistinct,
    policySelection:"retained_phase6_policy",holdoutUsedForTuning:false,fieldLabels:0};
  if (!usableDistinct) return {...output,state:"insufficient_distinct_validated_candidates",trials:[]};
  const keys = ["alpha","beta","gamma","delta"];
  const trialParams = [params,...keys.flatMap(key=>search[key].filter(value=>value!==params[key])
    .map(value=>({...params,[key]:value})))];
  const trials = trialParams.map(input=>{
    const results = scoreCandidates(rows,input);
    const chosen = results.map(row=>row.ranking[0]).filter(Boolean);
    const detours = results.filter(row=>row.ranking.length).map(row=>row.ranking[0].distance/row.shortest);
    return {params:input,coverage:chosen.length,
      meanUnknown:mean(chosen.map(route=>route.unknownRatio)),meanDistance:mean(chosen.map(route=>route.distance)),
      meanDetour:mean(detours),choices:results.map(row=>row.ranking[0]?.id??null)};
  });
  const objectives = row=>[-row.coverage,row.meanUnknown??Infinity,row.meanDetour??Infinity];
  const frontier = trials.filter(a=>!trials.some(b=>{
    const aa = objectives(a),bb = objectives(b);
    return bb.every((value,i)=>value<=aa[i])&&bb.some((value,i)=>value<aa[i]);
  }));
  return {...output,state:"sensitivity_replay_only",trials,frontier,
    limitation:"The five fixed A–E cases provide no independent validation cohort for replacing the phase 6 policy."};
}

function exportExternal(ae,live) {
  const validated = ae.flatMap(row=>row.providers.flatMap(call=>call.validated.map(item=>({
    odId:row.id,provider:call.provider,profile:call.profile,callId:call.callId,item,
  }))));
  const routes = validated.map(({odId,provider,profile,callId,item})=>({odId,provider,profile,callId,...item.route}));
  json("external_route_results.json",{realCallsOnly:true,probeStatus:live.status,routes});
  geojson("external_route_results.geojson",validated.map(({odId,provider,profile,item})=>
    line([odId,provider,profile,routeId(item.route)].join("/"),routeCoordinates(item.route),
      {odId,provider,profile,routeId:routeId(item.route),eligible:item.eligible,
        distanceMeters:routeDistance(item.route),durationSeconds:routeDuration(item.route),
        wheelchairStatus:item.wheelchairStatus,lastMeter:item.lastMeter,unknownRatio:item.unknownRatio,
        attribution:item.route.attribution,rawResponseReference:item.route.rawResponseReference})));
  const missing = validated.flatMap(({odId,provider,profile,item})=>item.missingSegments.map((segment,i)=>{
    const coordinates = routeCoordinates(segment)??[segment.from,segment.to];
    if (!Array.isArray(coordinates)||coordinates.length<2||coordinates.some(point=>!Array.isArray(point))) return null;
    return line([odId,provider,profile,routeId(item.route),i].join("/"),coordinates,
      {odId,provider,profile,routeId:routeId(item.route),status:"investigation_only",eligible:item.eligible,
        classification:segment.classification??segment.status??"local_data_missing",
        nearbyOsmWayIds:segment.nearbyOsmWayIds,distanceMeters:segment.distanceMeters,reason:segment.reason??null});
  }).filter(Boolean));
  geojson("missing_network_segments.geojson",missing);
  json("route_candidate_validation.json",{realCallsOnly:true,validated,admittedToLocalGraph:0});
  const alternatives = candidateCsv(ae);
  csv("route_candidate_comparison.csv",alternatives,["id","provider","profile","routeId","accepted",
    "distanceMeters","unknownRatio","originConnection","destinationConnection","stairs","wheelchairStatus","reasons","warnings"]);
  csv("route_provider_comparison.csv",providerCsv(ae),baseCsvHeader);
}

function exportFixture(geometry) {
  fs.mkdirSync(new URL("mock/",output),{recursive:true});
  const a = [1,1],b = [1.0002,1];
  const route = {routeId:"mock-geometry",provider:"ors",profile:"walk",origin:a,destination:b,
    geometry:[a,b],distanceMeters:22.2,durationSeconds:19,attribution:"Synthetic geometry fixture",
    providerGraphVersion:null,sourceTimestamp:null,pedestrianStatus:"provider_candidate",
    wheelchairStatus:"unknown",segmentEvidence:[],warnings:[],rawResponseReference:null};
  const result = geometry.validateExternalRoute(route,{points:[],edges:[]});
  assert(result.eligible);
  assert.equal(result.wheelchairStatus,"unknown");
  assert.equal(result.unknownRatio,1);
  assert.equal(result.lastMeter.destination.lastMeterConnectionStatus,"unknown");
  json("mock/geometry_validation.json",{mockOnly:true,actualNetworkCalls:0,result});
}

export async function main(geometry) {
  fs.mkdirSync(output,{recursive:true});
  const selected = validateParameters(read("phase6/best_parameters.json").params);
  const input = loadInputs();
  const raw = new Map(read("sinchon_osm_expanded.json").elements.filter(e=>e.type==="node").map(e=>[String(e.id),e]));
  const place = places(input,raw);
  const runtime = engine(input,selected);
  const live = normalizedLive();
  const validationGraph = reviewGraph(input,raw);
  const ae = evaluateAe(runtime,validationGraph,place,live,selected,geometry);
  const baseA = read("phase6/route_coverage_comparison.json").bench.find(row=>row.id==="A").prior55;
  assert.deepEqual(ae[0].local[0].route.edgeIds,baseA.edgeIds);
  const campus = runtime.local({id:"campus-regression",from:"4421562840",to:"4421552537"},"core","walk");
  assert.equal(campus.route.distance,18.666677);
  const od = benchmarkOd(runtime);
  const service = serviceBenchmark(runtime,place);
  const serviceSuccess = service.filter(row=>row.coreFound);
  assert(service.find(row=>row.id==="S09").ordinaryWalkFound,"Stairs-only service baseline did not route");
  assert(!service.find(row=>row.id==="S09").coreFound,"Stairs-only service case routed with avoid-steps");
  assert.equal(new Set(service.map(row=>[row.originSource,row.destinationSource].sort().join("|"))).size,service.length);
  exportExternal(ae,live);
  exportFixture(geometry);
  json("ae_route_results.json",{cases:ae,campusRegression:localSummary(campus)});
  csv("service_od_benchmark.csv",service);
  const coverage = {
    dataVersion:input.snapshot,phase6:{holdoutFound:15,holdoutN:18,aeFound:1,aeN:5},
    ae:routeSummaries(ae),od,
    service:{n:service.length,coreFound:serviceSuccess.length,
      coreRate:ratio(serviceSuccess.length,service.length),
      completeOsmEndpoints:serviceSuccess.filter(row=>row.completeOsmEndpointConnection).length,
      verifiedOsmWheelchair:service.filter(row=>row.wheelchairEvidenceFound).length,
      fieldVerifiedWheelchair:0,external:"not_run_public_service_quota",
      timing:timings(service.map(row=>row.coreElapsedMs)),
      unknownDistanceRatio:mean(serviceSuccess.map(row=>row.unknownRatio))},
    constraints:{addedLocalEdges:runtime.audit.additions.length,explicitViolationsInLocalAcceptedRoutes:0,
      explicitOsmRestrictionReviewSegments:validationGraph.restrictedReviewSegments,
      newlyApprovedExternalGraphSegments:0},
    note:"Returned provider geometry, validated candidate geometry, complete endpoint topological evidence, and field access are reported separately.",
  };
  json("route_coverage_comparison.json",coverage);
  const optimization = recheck(ae,selected);
  json("optimization_recheck.json",optimization);
  console.log(JSON.stringify({ae:coverage.ae,od:{all:od.all,holdout:od.holdout},service:coverage.service,
    optimization:{state:optimization.state,trials:optimization.trials.length}},null,2));
}

if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const geometry = await import("../app/external-validation.ts");
  await main(geometry);
}
