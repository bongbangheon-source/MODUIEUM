import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {loadInputs} from "./optimize_sinchon_routing.mjs";
import {auditTier2,createRoutingModel,routeCost,validateParameters} from "./phase6_routes.mjs";
import {selectExternalRoutes} from "../app/external-validation.ts";

const base = new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const output = new URL("phase8/",base);
const read = name => JSON.parse(fs.readFileSync(new URL(name,base),"utf8"));
const exists = name => fs.existsSync(new URL(name,base));
const mean = values => values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
const ratio = (n,d) => d ? n/d : null;
const osm = "https://www.openstreetmap.org/node/";
const trusted = new Set(["verified_osm_topology","authoritative_mapped_connection","field_verified_connection"]);
const supportedNames = [
  ["gwangbok","광복관",["12799886463","12799886474"]],
  ["daewoo","대우관",["12799895037","12799895039","12799895042","13310876316"]],
  ["ujeong","우정원",["13188295726","13188295732"]],
];
const servicePairs = [
  ["subway_to_cafe","3404915393","13754452392"],
  ["subway_to_cafe","3404915396","13754452392"],
  ["subway_to_cafe","3404915398","13754452392"],
  ["subway_to_cafe","3404915397","13754452392","wheelchair"],
  ["subway_to_restaurant","3404915393","13318701305"],
  ["subway_to_restaurant","3404915396","13318701305"],
  ["subway_to_restaurant","3404915400","13318701305"],
  ["university_to_cafe","5799952872","13754452392"],
  ["university_to_cafe","13279077615","13754452392"],
  ["university_to_cafe","4631204190","13754452392"],
  ["university_to_restaurant","5799952872","13318701305"],
  ["university_to_restaurant","13279077615","13318701305"],
  ["university_to_restaurant","12537524481","13318701305"],
  ["building_to_building","12537524481","4631204190"],
  ["building_to_building","12557505872","12557505881"],
  ["building_to_building","13073787267","4631204190"],
  ["building_to_building","12799895037","13188295732"],
  ["building_to_building","12556885288","12799886474"],
  ["campus_internal","5799952872","12799886463"],
  ["campus_internal","13279077615","13073787267"],
  ["campus_internal","12557505881","13188295732"],
  ["campus_internal","12557505872","13073787267"],
  ["wheelchair_constrained","13279077615","12556885288","wheelchair"],
  ["wheelchair_constrained","12799886463","12557505881","wheelchair"],
  ["wheelchair_constrained","11662278287","11662278292","wheelchair"],
  ["wheelchair_constrained","12674932114","13227209317","wheelchair"],
  ["wheelchair_constrained","12799895037","12571289108","wheelchair"],
  ["multiple_entrances","12537524481","gwangbok"],
  ["multiple_entrances","13279077615","daewoo","wheelchair"],
  ["multiple_entrances","3404915398","ujeong"],
  ["insufficient_entrance_data","12557505881","sogang"],
  ["insufficient_entrance_data","3404915394","3404904818"],
  ["insufficient_entrance_data","12557505872","13200657190"],
  ["insufficient_entrance_data","12537524481","12557471870"],
];

function json(name,value) {
  const file = new URL(name,output), temporary = new URL(name+".tmp",output);
  fs.writeFileSync(temporary,JSON.stringify(value,null,2)+"\n","utf8");
  fs.renameSync(temporary,file);
}

function csv(name) {
  const [header,...rows] = fs.readFileSync(new URL(name,base),"utf8").trim().split(/\r?\n/);
  const cells = line=>[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(row=>row[1].replaceAll('""','"'));
  const keys = cells(header);
  return rows.map(line=>Object.fromEntries(cells(line).map((value,i)=>[keys[i],value])));
}

const keyPair = (a,b) => [a,b].sort().join("~");
const nodeName = point => point.tags?.["name:ko"]??point.tags?.name??point.tags?.description;
const msSummary = durations => ({
  count:durations.length,meanMs:mean(durations),
  p95Ms:durations.length?[...durations].sort((a,b)=>a-b)[Math.ceil(durations.length*.95)-1]:null,
});

function observeEntrances(input,raw) {
  const safeConnections = new Set(input.edges.flatMap(edge=>[edge.from,edge.to]));
  const entrances = new Map([...raw].flatMap(([id,point])=>{
    const t = point.tags??{};
    if (!nodeName(point)||!(t.entrance||t.barrier==="gate"||t.railway==="subway_entrance")) return [];
    const connected = input.nodes.has(id)&&safeConnections.has(id);
    return [[id,{entranceId:id,name:nodeName(point),entrancePoint:[point.lon,point.lat],
      entranceType:t.railway==="subway_entrance"?"subway_exit":t.barrier==="gate"?"gate":t.entrance,
      connectedGraphNodeId:connected?id:null,connectionStatus:connected?"verified_osm_topology":"disconnected",
      wheelchairAccessibility:t.wheelchair??null,width:t.width??null,ramp:t.ramp??null,
      openingHours:t.opening_hours??null,level:t.level??null,source:osm+id,sourceTimestamp:point.timestamp??null}]];
  }));
  const places = new Map([...entrances].map(([id,entry])=>[id,{placeId:id,placeName:entry.name,
    representativePoint:null,representativeSource:null,entrances:[entry]}]));
  for (const [id,name,ids] of supportedNames) {
    const entries = ids.map(n=>entrances.get(n));
    assert(entries.every(entrance=>entrance?.name.startsWith(name)),"Unproven group membership: "+name);
    places.set(id,{placeId:id,placeName:name,representativePoint:null,representativeSource:null,
      groupingBasis:"Each OSM entrance explicitly names the same building. Floor-specific and indoor destinations are separate.",
      entrances:entries});
  }
  places.set("sogang",{placeId:"sogang",placeName:"서강대학교 정문",representativePoint:input.prior.landmarks.sogang.reference.position,
    representativeSource:"https://place.map.kakao.com/10043389",entrances:[]});
  return places;
}

function serviceBenchmark(input,raw,params,context) {
  const previous = csv("phase7/service_od_benchmark.csv");
  const priorHoldout = csv("phase6/od_benchmark_dataset.csv").filter(row=>row.split==="test");
  const sourceId = value => value.startsWith(osm)?value.slice(osm.length):value.endsWith("10043389")?"sogang":value;
  const excluded = new Set([
    ...previous.map(row=>keyPair(sourceId(row.originSource),sourceId(row.destinationSource))),
    ...priorHoldout.map(row=>keyPair(row.from,row.to)),
  ]);
  const places = observeEntrances(input,raw);
  const modes = ["walk","wheelchair","verified"];
  const models = Object.fromEntries(modes.map(mode=>[mode,createRoutingModel(input.nodes,input.edges,mode)]));
  const additions = auditTier2(input.nodes,input.edges,input.ways).additions;
  const expanded = additions.length?Object.fromEntries(modes.map(mode=>[mode,
    createRoutingModel(input.nodes,[...input.edges,...additions],mode,false)])):models;
  const score = localScorer(input,context);
  const pairsSeen = new Set();
  const rows = servicePairs.map(([category,from,to,profile="walk"],index)=>{
    const origin = places.get(from),destination = places.get(to);
    assert(origin&&destination,"Missing observed service endpoints: "+from+" "+to);
    const pair = keyPair(from,to);
    assert(!pairsSeen.has(pair)&&!excluded.has(pair),"Duplicate service OD pair "+pair);
    pairsSeen.add(pair);
    for (const a of origin.entrances) for (const b of destination.entrances)
      assert(!excluded.has(keyPair(a.entranceId,b.entranceId)),"Overlapping entrance pair "+pair);
    const endpoints = place=>place.entrances.filter(entry=>entry.connectedGraphNodeId).map(entry=>({
      id:entry.connectedGraphNodeId,source:entry.source,priority:1,distance:0,
    }));
    const fromEntrances = endpoints(origin),toEntrances = endpoints(destination);
    const id = "P8-"+(index+1).toString().padStart(2,"0");
    const request = {id,from:fromEntrances[0]?.id??null,to:toEntrances[0]?.id??null,fromEntrances,toEntrances};
    // Each exact recorded entrance is evaluated at its own graph node. No representative-to-entrance edge is synthesized.
    const all = {...params,maxSnapCandidates:Math.max(1,fromEntrances.length,toEntrances.length)};
    const started = performance.now();
    const core = models[profile].compute(request,all,{details:true});
    const result = core.reason ? expanded[profile]===models[profile]?core:
      expanded[profile].compute(request,all,{details:true}) : core;
    const eligible = [result,result.shortest,result.uncertaintyMinimum].filter(route=>route?.edgeIds);
    const unique = [...new Map(eligible.map(route=>[route.edgeIds.join(","),route])).values()];
    const scored = unique.map(route=>{
      const u = score(route);
      return {route,u,cost:routeCost(route.distance,{u:u.score,m:route.m,x:route.x},params)};
    }).sort((a,b)=>a.cost-b.cost||a.route.distance-b.route.distance);
    const best = scored[0]??null;
    const verified = models.verified.compute(request,all);
    const ordinary = profile==="walk"?result:models.walk.compute(request,all);
    const latencyMs = performance.now()-started;
    const route = best?.route;
    if (route) assert(Object.values(route.violations).every(n=>n===0));
    return {id,category,profile,origin,destination,coreFound:!core.reason,eligibleCandidate:!!route,
      integratedCandidateBasis:"local_observation_only_no_external_call",ordinaryWalkFound:!ordinary.reason,
      selectedGraphEntrances:route?[route.nodes[0],route.nodes.at(-1)]:null,
      fullEntranceConnection:!!route&&origin.entrances.some(p=>p.connectedGraphNodeId===route.nodes[0])&&
        destination.entrances.some(p=>p.connectedGraphNodeId===route.nodes.at(-1)),
      fieldVerified:false,verifiedOsmWheelchair:!verified.reason,
      phase6:route?{u:result.u,unknownRatio:result.unknownRatio,distanceMeters:result.distance}:null,
      contextual:best?{u:best.u.score,unknownRatio:best.u.unknownRatio,distanceMeters:route.distance,
        unknownDistanceMeters:best.u.unknownRatio*route.distance,missing:best.u.missing,cost:best.cost}:null,
      distanceMeters:route?.distance??null,
      estimatedSeconds:route?Math.ceil(route.distance/(profile==="wheelchair"?1:1.3)):null,
      knownConstraintViolations:route?.violations??null,
      latencyMs,failure:result.reason??null,externalAttempted:false};
  });
  const selected = rows.filter(row=>row.eligibleCandidate);
  assert.equal(new Set(rows.map(row=>row.selectedGraphEntrances?keyPair(...row.selectedGraphEntrances):row.id)).size,rows.length);
  assert(rows.length>=30);
  return {rows,summary:{
    cases:rows.length,profiles:Object.fromEntries(modes.map(name=>[name,rows.filter(row=>row.profile===name).length])),
    integratedCandidates:selected.length,integratedCandidateRate:ratio(selected.length,rows.length),
    candidatesMeasure:"local_only_no_external_probe",
    fullEntranceConnections:rows.filter(row=>row.fullEntranceConnection).length,
    fullEntranceConnectionRate:ratio(rows.filter(row=>row.fullEntranceConnection).length,rows.length),
    verifiedOsmWheelchair:rows.filter(row=>row.verifiedOsmWheelchair).length,fieldVerifiedWheelchair:0,
    meanContextualUnknownRatio:mean(selected.map(row=>row.contextual.unknownRatio)),
    meanPriorUnknownRatio:mean(selected.map(row=>row.phase6.unknownRatio)),
    externalCalls:0,externalReliance:null,apiFailureRate:null,
    testedLocalLatency:msSummary(rows.map(row=>row.latencyMs)),networkEndToEndLatency:null,
    knownConstraintViolations:0,withMultipleEntrances:rows.filter(row=>row.category==="multiple_entrances").length,
    comparedAgainst:{phase7ServicePairs:previous.length,phase6Holdout:priorHoldout.length,overlap:0},
  }};
}

function localScorer(input,context) {
  const edges = new Map(input.edges.map(edge=>[edge.id,{...edge,snapshotAt:input.snapshot}]));
  return route=>withMissingCoverage(context.assessLocalContext(route,edges,input.nodes));
}

function withMissingCoverage(item) {
  const total = item.segments.reduce((sum,segment)=>sum+segment.distance,0);
  const missing = item.segments.filter(segment=>segment.missing.length||segment.conflicts.length||segment.partial.length)
    .reduce((sum,segment)=>sum+segment.distance,0);
  return {...item,unknownRatio:total?missing/total:1};
}

function landmarkState(phase8,key,prior,recordedStatus,routeId,role) {
  const record = phase8?.landmarks?.[key];
  const reviewed = record?.providerSnaps.find(snap=>snap.routeId===routeId&&snap.role===role);
  if (reviewed) return reviewed.lastMeterConnectionStatus;
  const supplied = record?.connections??[];
  const accepted = supplied.find(conn=>trusted.has(conn.connectionStatus));
  if (accepted&&recordedStatus==="verified") return accepted.connectionStatus;
  if (supplied.length) {
    if (supplied.some(conn=>conn.connectionStatus==="disconnected")) return "disconnected";
    if (supplied.some(conn=>conn.connectionStatus==="candidate_connection")) return "candidate_connection";
    if (recordedStatus==="verified"&&prior.node&&accepted) return accepted.connectionStatus;
    return "unknown";
  }
  return recordedStatus==="verified"&&prior.node?"verified_osm_topology":key==="ewha"?"disconnected":"unknown";
}

function rank(candidates,params,scoreField) {
  const min = Math.min(...candidates.map(value=>value.distanceMeters));
  return candidates.filter(value=>params.delta===null||value.distanceMeters<=min*(1+params.delta)+1e-8)
    .map(value=>({...value,cost:routeCost(value.distanceMeters,{u:value[scoreField],m:value.m,x:value.x},params)}))
    .sort((a,b)=>a.cost-b.cost||a.distanceMeters-b.distanceMeters||a.id.localeCompare(b.id));
}

const landmarkPairs = {A:["yonsei","sinchon"],B:["sinchon","ewha"],C:["sinchon","sogang"],
  D:["yonsei","sogang"],E:["yonsei","ewha"]};
function replay(input,context,phase8,params) {
  const previous = read("phase7/ae_route_results.json");
  const scoreLocal = localScorer(input,context);
  const rows = previous.cases.map(row=>{
    const [originKey,destinationKey] = landmarkPairs[row.id];
    return {id:row.id,origin:row.origin,destination:row.destination,profiles:["walk","wheelchair"].map(profile=>{
      const primary = row.local.find(item=>item.layer==="core"&&item.profile===profile&&item.success);
      const extended = row.local.find(item=>item.layer==="expanded"&&item.profile===profile&&item.success);
      const usedLocal = primary??extended;
      const providerItems = row.providers.filter(call=>call.profile===profile&&call.attempted)
        .flatMap(call=>call.validated.map(item=>({item,call})));
      const accepted = providerItems.filter(({item})=>item.eligible&&item.reasons.length===0);
      const replayed = accepted.map(({item,call})=>({item,call,contextual:withMissingCoverage(context.assessExternalContext(item,params))}));
      const contextualPool = replayed.map(({item,contextual})=>({...item,costBasis:{...item.costBasis,u:contextual.score}}));
      const unique = selectExternalRoutes(contextualPool,usedLocal?.geometry?[usedLocal.geometry]:[],params);
      const selectedExternal = [unique.recommended,...unique.alternatives].filter(Boolean);
      const remote = replayed.map(({item,call,contextual})=>({
        id:item.route.routeId,provider:item.route.provider,profile,sourceTimestamp:item.route.sourceTimestamp,
        recordedCallSource:"phase7/live/provider_calls.json",replayOnly:true,providerGraphVersion:item.route.providerGraphVersion,
        distanceMeters:item.route.distanceMeters,durationSeconds:item.route.durationSeconds,phase7U:item.costBasis.u,
        phase8U:contextual.score,m:item.costBasis.m,x:item.costBasis.x,
        phase7UnknownRatio:item.unknownRatio,phase8InformationUnknownRatio:contextual.unknownRatio,
        missing:contextual.missing,conflicts:contextual.conflicts,
        wheelchairStatus:item.wheelchairStatus,fieldVerified:false,
        originStatus:landmarkState(phase8,originKey,row.origin,item.lastMeter.origin.lastMeterConnectionStatus,item.route.routeId,"origin"),
        destinationStatus:landmarkState(phase8,destinationKey,row.destination,item.lastMeter.destination.lastMeterConnectionStatus,item.route.routeId,"destination"),
        lastMeter: item.lastMeter,
        geometry:item.route.geometry,recordedElapsedMs:call.elapsedMs,remainingProblems:item.warnings,
        knownViolations:item.reasons,segments:contextual.segments,
      }));
      const localContext = usedLocal ? scoreLocal(usedLocal.route) : null;
      const local = usedLocal?{
        id:"local:"+row.id,provider:usedLocal.layer,profile,distanceMeters:usedLocal.route.distance,
        durationSeconds:usedLocal.durationSeconds,phase7U:usedLocal.route.u,phase8U:localContext.score,
        m:usedLocal.route.m,x:usedLocal.route.x,phase7UnknownRatio:usedLocal.route.unknownRatio,
        phase8InformationUnknownRatio:localContext.unknownRatio,geometry:usedLocal.geometry,
        originStatus:landmarkState(phase8,originKey,row.origin,"verified"),
        destinationStatus:landmarkState(phase8,destinationKey,row.destination,"verified"),
        knownViolations:Object.entries(usedLocal.route.violations).filter(([,n])=>n>0).map(([name])=>name),
        sourceTimestamp:input.snapshot,fieldVerified:false,wheelchairStatus:"unknown",
        missing:localContext.missing,conflicts:localContext.conflicts,segments:localContext.segments,
      }:null;
      const candidateIds = new Set(selectedExternal.map(candidate=>candidate.route.routeId));
      const options = [...(local?[local]:[]),...remote.filter(item=>candidateIds.has(item.id))];
      const phase7Ranking = rank(options,params,"phase7U");
      const phase8Ranking = rank(options,params,"phase8U");
      const recommendation = phase8Ranking[0]??null;
      const shortest = [...phase8Ranking].sort((a,b)=>a.distanceMeters-b.distanceMeters)[0]??null;
      const minimum = [...phase8Ranking].sort((a,b)=>a.phase8U-b.phase8U||a.cost-b.cost)[0]??null;
      const alternative = value=>value?.id===recommendation?.id?null:value?.id??null;
      assert(options.every(option=>option.knownViolations.length===0));
      return {profile,localSucceeded:!!local,externalSucceeded:providerItems.length>0,
        externalValidated:remote.length,finalCandidateProvided:!!recommendation,
        originConnectionStatus:recommendation?.originStatus??"unknown",
        destinationConnectionStatus:recommendation?.destinationStatus??"unknown",
        completeDocumentedEntranceConnection:!!recommendation&&trusted.has(recommendation.originStatus)&&trusted.has(recommendation.destinationStatus),
        fieldVerifiedWheelchair:false,
        phase7RecommendationId:row.roles[profile]?.recommended?.id??null,
        ranking:{phase7Context:phase7Ranking.map(({id,cost})=>({id,cost})),
          phase8Context:phase8Ranking.map(({id,cost})=>({id,cost})),shortestAlternativeId:alternative(shortest),
          uncertaintyMinimumAlternativeId:minimum?.id===shortest?.id?null:alternative(minimum)},
        recommendedId:recommendation?.id??null,candidates:options,replayedAcceptedCount:remote.length,
        duplicateCount:unique.duplicates.length,recordedRejected:providerItems.filter(({item})=>!item.eligible)
          .map(({item})=>({id:item.route.routeId,reasons:item.reasons})),
        externalRequestsThisPhase:0};
    })};
  });
  const walk = rows.map(row=>row.profiles.find(item=>item.profile==="walk"));
  return {rows,summary:{cases:rows.length,candidateProvided:walk.filter(row=>row.finalCandidateProvided).length,
    coreFound:walk.filter(row=>row.localSucceeded).length,
    completeDocumentedEntranceConnections:walk.filter(row=>row.completeDocumentedEntranceConnection).length,
    knownConstraintViolations:0,
    fieldVerifiedWheelchair:0,prior:{candidateProvided:5,completeDocumentedEntranceConnections:1,fieldVerifiedWheelchair:0},
    providerResultsBasis:"phase7_real_recordings_replayed_locally",
    externalRequestsThisPhase:0,replayedRouteGeometries:rows.flatMap(row=>row.profiles)
      .reduce((total,item)=>total+item.replayedAcceptedCount+item.recordedRejected.length,0)}};
}

function distributions(ae,service) {
  const candidates = ae.rows.flatMap(row=>row.profiles.flatMap(profile=>profile.candidates));
  const selected = ae.rows.flatMap(row=>row.profiles.flatMap(profile=>profile.candidates.filter(x=>x.id===profile.recommendedId)));
  const modelSegments = candidates.flatMap(candidate=>candidate.segments??[]);
  const byKind = Object.fromEntries([...new Set(modelSegments.map(item=>item.kind??"ordinary"))].map(kind=>{
    const part = modelSegments.filter(item=>(item.kind??"ordinary")===kind);
    const counts = Object.fromEntries([...new Set(part.flatMap(item=>item.missing??[]))].map(name=>
      [name,part.filter(item=>item.missing?.includes(name)).length]));
    return [kind,{n:part.length,missingByAttribute:counts}];
  }));
  return {scope:"distance-weighted information deficiency varies by segment context",
    status:"heuristic_not_field_calibrated",fieldLabels:0,allDistinctCandidates:candidates.length,
    aeSelectedCount:selected.length,
    aeSelected:{phase7MeanHeuristicU:mean(selected.map(candidate=>candidate.phase7U)),
      phase8MeanHeuristicU:mean(selected.map(candidate=>candidate.phase8U)),
      phase7MeanUnknownAccessibilityDistanceRatio:mean(selected.map(candidate=>candidate.phase7UnknownRatio)),
      phase8MeanContextualMissingInformationDistanceRatio:mean(selected.map(candidate=>candidate.phase8InformationUnknownRatio))},
    separateDefinitions:"Phase 7 unknown tracks wheelchair evidence state. Phase 8 missing tracks at least one applicable information item.",
    serviceSummary:service.summary,byKind};
}

function recheck(ae,params,admitted) {
  const space = read("phase6/parameter_search_space.json");
  const pool = ae.rows.flatMap(row=>row.profiles.map(item=>({id:row.id+":"+item.profile,candidates:item.candidates})));
  const keys = ["alpha","beta","gamma","delta"];
  const configs = [params,...keys.flatMap(key=>space[key].filter(value=>value!==params[key])
    .map(value=>({...params,[key]:value})))];
  const trials = configs.map(config=>{
    const choices = pool.map(row=>rank(row.candidates,config,"phase8U")[0]??null);
    const selected = choices.filter(Boolean);
    return {params:config,covered:selected.length,chosen:choices.map(x=>x?.id??null),
      meanUncertainty:mean(selected.map(x=>x.phase8U)),meanDistance:mean(selected.map(x=>x.distanceMeters))};
  });
  const metrics = item=>[-item.covered,item.meanUncertainty??Infinity,item.meanDistance??Infinity];
  const frontier = trials.filter(a=>!trials.some(b=>{
    const x = metrics(a), y = metrics(b);
    return y.every((value,i)=>value<=x[i])&&y.some((value,i)=>value<x[i]);
  }));
  return {originalParams:params,retainedParams:params,source:"phase6/best_parameters.json",
    appliedPolicySearch:false,reason:"Insufficient new linked ground-truth observations. The recorded cases are a fixed comparison pool.",
    newlyAdmittedConnections:admitted,heldOutDataUsedForTuning:false,independentFieldLabels:0,
    sensitivityBasis:"descriptive fixed-pool rank replay only",
    rankingPatterns:new Set(trials.map(item=>JSON.stringify(item.chosen))).size,trials,frontier};
}

export async function main(context) {
  const input = loadInputs();
  const raw = new Map(read("sinchon_osm_expanded.json").elements.filter(row=>row.type==="node").map(row=>[String(row.id),row]));
  const params = validateParameters(read("phase6/best_parameters.json").params);
  const lastMeter = exists("phase8/last_meter_validation.json")?read("phase8/last_meter_validation.json"):null;
  const admitted = exists("phase8/validated_connections.geojson")?read("phase8/validated_connections.geojson").features
    .filter(feature=>feature.properties.admittedNewConnection===true).length:0;
  const baselineFiles = ["phase7/ae_route_results.json","phase7/provider_connection_diagnostics.json",
    "phase7/route_candidate_validation.json","phase7/missing_network_segments.geojson","phase7/route_coverage_comparison.json",
    "phase6/best_parameters.json"];
  const baseline = Object.fromEntries(baselineFiles.map(file=>[file,
    createHash("sha256").update(fs.readFileSync(new URL(file,base))).digest("hex")]));
  const ae = replay(input,context,lastMeter,params);
  assert.equal(ae.summary.candidateProvided,5);
  assert.equal(ae.summary.coreFound,1);
  assert.equal(ae.summary.replayedRouteGeometries,20);
  const service = serviceBenchmark(input,raw,params,context);
  fs.mkdirSync(output,{recursive:true});
  json("ae_route_results.json",{dataVersion:input.snapshot,lastMeterEvidenceIncluded:!!lastMeter,baseline,...ae});
  json("service_benchmark_results.json",{dataVersion:input.snapshot,baseline,...service});
  json("route_ranking_comparison.json",{params,rows:ae.rows.flatMap(({id,profiles})=>profiles.map(item=>({
    id,profile:item.profile,originalRecordedRecommendation:item.phase7RecommendationId,
    newRecommendation:item.recommendedId,...item.ranking})))});
  json("accessibility_uncertainty_analysis.json",distributions(ae,service));
  json("optimization_recheck.json",recheck(ae,params,admitted));
  console.log(JSON.stringify({ae:ae.summary,service:service.summary,lastMeterEvidenceIncluded:!!lastMeter,admitted},null,2));
}

if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  await main(await import("../app/accessibility-evidence.ts"));
