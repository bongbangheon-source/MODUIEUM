import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {matchPlace,comparePlaces} from "../app/phase9-place-matching.ts";
import {assessRouteEvidence,checkPassage,factsFromEdge} from "../app/route-accessibility.ts";
import {loadInputs} from "./optimize_sinchon_routing.mjs";
import {createRoutingModel,validateParameters} from "./phase6_routes.mjs";

const base = new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const output = new URL(process.argv.includes("--phase10-output")?"phase10/replay/":"phase9/",base);
const path = file => new URL(file,base);
const read = file => JSON.parse(fs.readFileSync(path(file),"utf8"));
const optional = file => fs.existsSync(path(file))?read(file):null;
const mean = values => values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const ratio = (n,d) => d?n/d:null;
const count = (rows,field) => Object.fromEntries([...new Set(rows.map(row=>row[field]))]
  .map(key=>[key,rows.filter(row=>row[field]===key).length]));
const knownConnection = new Set(["verified_osm_topology","authoritative_mapped_connection","field_verified_connection"]);
const osmUrl = "https://www.openstreetmap.org/";
const bulkSource = "phase9/phase9_accessibility_evidence.json";
const cloudSource = "phase9/phase9_accessibility_cloud_results.json";
const matchingFile = "phase9_place_matching_results.json";

function json(file,value) {
  const name = new URL(file,output), temporary = new URL(file+".tmp",output);
  fs.writeFileSync(temporary,JSON.stringify(value,null,2)+"\n","utf8");
  fs.renameSync(temporary,name);
}

function osmPlaces() {
  const paths = ["sinchon_osm_expanded.json","phase8/osm/ewha_area.json","phase8/osm/sogang_area.json"];
  const collection = new Map();
  for (const filename of paths) for (const item of (optional(filename)?.elements??[])) {
    const t = item.tags??{};
    const name = t["name:ko"]??t.name??t.description;
    if (!name||!(t.entrance||t.barrier==="gate"||t.railway==="subway_entrance"||t.amenity||t.building)) continue;
    if (t.entrance==="no") continue;
    const entrance = !!t.entrance||t.barrier==="gate"||t.railway==="subway_entrance";
    const category = t.railway==="subway_entrance"?"subway_station":t.amenity??t.building??null;
    const id = item.type+":"+item.id;
    const candidate = {source:"osm",id,name,
      identifiers:[{namespace:"osm:"+item.type,value:String(item.id)}],
      aliases:typeof t["description:ko"]==="string"?[t["description:ko"]]:[],
      address:t["addr:full"]??(t["addr:street"]&&t["addr:housenumber"]?
        [t["addr:city"],t["addr:district"],t["addr:street"],t["addr:housenumber"]].filter(Boolean).join(" "):null),
      category,position:item.type==="node"?[item.lon,item.lat]:null,positionRole:entrance?"entrance":"representative",
      entranceNumber:t.railway==="subway_entrance"?t.ref??null:null,level:t.level??null,sourceUrl:osmUrl+item.type+"/"+item.id,
      observedAt:item.timestamp??null,version:item.version??0};
    if ((collection.get(id)?.version??-1)<=candidate.version) collection.set(id,candidate);
  }
  return [...collection.values()];
}

function kakaoPlace(entry) {
  const map = {CE7:"cafe",FD6:"restaurant",SW8:"subway_station",HP8:"hospital",AD5:"hotel"};
  const name = entry.place_name;
  return {source:"kakao",id:String(entry.id),name,address:entry.road_address_name||entry.address_name||null,
    category:map[entry.category_group_code]??(/지하철출구/.test(entry.category_name??"")?"subway_station":null),
    position:[Number(entry.x),Number(entry.y)],positionRole:"representative"};
}

function kakaoArchive() {
  const archived = read("phase3/kakao-landmark-references.json");
  return Object.values(archived).flat().map(kakaoPlace);
}

function officialBaselines() {
  const old = read("phase8/public_accessibility_data.json").observations;
  return old.filter(item=>item.sourceId.toLowerCase().replaceAll("-","")==="seouloa23030").flatMap(item=>{
    const row = item.rawRecord??{};
    const serial = row.FACL_INF_ID;
    return serial?[{source:"phase8-oa23030",id:String(serial),name:item.placeName,position:item.coordinate??null,
      address:item.value?.address??null,category:item.value?.type??null,positionRole:"representative",
      identifiers:[{namespace:"seoul-oa23030-management-serial",value:String(serial)}],
      sourceUrl:item.sourceUrl,observedAt:item.observedAt}]:[];
  });
}

function comparePopulation(records,targets) {
  return records.map(record=>{
    const result = matchPlace(record,targets);
    return {recordId:record.id,name:record.name,status:result.status,confirmedTargetId:result.target?.id??null,
      details:result.matches.map(({target,...result})=>({targetId:target.id,targetName:target.name,
        targetSource:target.source,sourceUrl:target.sourceUrl??null,...result}))};
  });
}

function matchSummary(rows) {
  const classifications = count(rows,"status");
  return {n:rows.length,classifications,confirmedRate:ratio(classifications.confirmed??0,rows.length)};
}

function loadEnvironment() {
  for (const file of [".env.local",".env"]) if (fs.existsSync(file)) process.loadEnvFile(file);
}
const queryPrograms = [
  ["이대역 2호선 1번출구","osm","node:3404904818",[126.9456142,37.5568458]],
  ["서강대학교 정문","kakao","10043389",[126.937925314256,37.5516352233547]],
  ["연세대학교 정문","osm","node:5799952872",[126.9368064,37.5604517]],
];

async function queryKakao(osm,archive) {
  loadEnvironment();
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) return {status:"key_missing",attempted:0,queries:[]};
  const queries = [];
  for (const [keyword,source,id,position] of queryPrograms) {
    const target = (source==="osm"?osm:archive).find(item=>item.id===id);
    const url = new URL("https://dapi.kakao.com/v2/local/search/keyword.json");
    url.search = new URLSearchParams({query:keyword,x:String(position[0]),y:String(position[1]),radius:"250",size:"3"}).toString();
    let response;
    try {
      response = await fetch(url,{headers:{Authorization:"KakaoAK "+key,Accept:"application/json"},
        signal:AbortSignal.timeout(5500),redirect:"error",cache:"no-store"});
    } catch (error) {
      queries.push({keyword,httpStatus:null,status:["AbortError","TimeoutError"].includes(error.name)?"timeout":"network_error"});
      continue;
    }
    const httpStatus = response.status;
    if (!response.ok) {
      queries.push({keyword,httpStatus,status:"http_error"});
      if (httpStatus===429) break;
      continue;
    }
    const data = await response.json().catch(()=>null);
    if (!Array.isArray(data?.documents)) {
      queries.push({keyword,httpStatus,status:"invalid_response"});
      continue;
    }
    const records = data.documents.filter(item=>typeof item.place_name==="string"&&typeof item.id==="string");
    const statuses = target?records.map(item=>comparePlaces(kakaoPlace(item),target)):[];
    // Store aggregates only. Kakao response records, coordinates, identifiers, and authentication stay out of this benchmark data.
    queries.push({keyword,httpStatus,status:"success",returned:records.length,appliedComparisons:statuses.length,
      classifications:count(statuses,"status"),targetScope:source==="kakao"?"same_provider_reference":"cross_provider"});
  }
  return {status:"limited_live_probe",attempted:queries.length,success:queries.filter(row=>row.status==="success").length,
    checkedAt:new Date().toISOString(),
    sourceUrl:"https://developers.kakao.com/docs/ko/kakaomap/rest-api",queries,
    scope:"3 bounded place searches maximum. Only aggregate matching counts retained."};
}

async function placeMatching(liveKakao) {
  const bulk = optional(bulkSource),cloud = optional(cloudSource);
  const official = bulk?.records??[];
  const osm = osmPlaces(),archive = kakaoArchive();
  const approval = (cloud?.places??[]).filter(row=>row.publicDisplayAllowed===true&&row.licenseUrl);
  const cloudPlaces = approval.map(place=>({...place,source:"accessibility_cloud",positionRole:"representative"}));
  const contexts = {
    seoulVsPhase8Official:comparePopulation(official,officialBaselines()),
    seoulVsOsm:comparePopulation(official,osm),
    seoulVsKakaoArchived:comparePopulation(official,archive),
    cloudVsOsm:comparePopulation(cloudPlaces,osm),
    cloudVsKakaoArchived:comparePopulation(cloudPlaces,archive),
    cloudVsSeoulCsv:comparePopulation(cloudPlaces,official),
  };
  const savedMatching = optional("phase9/"+matchingFile);
  const live = liveKakao?await queryKakao(osm,archive):
    savedMatching?.kakaoLive??{status:"not_requested",attempted:0,queries:[]};
  if (!liveKakao&&live.attempted&&live.executedDuringThisRun&&!live.checkedAt)
    live.recordedArtifactTimestamp = fs.statSync(path("phase9/"+matchingFile)).mtime.toISOString();
  const kakaoLive = {...live,executedDuringThisRun:liveKakao&&live.attempted>0};
  const probes = archive.filter(point=>["17492172","10043389"].includes(point.id)).map(record=>{
    // Quantify the saved coordinates independently of identity matching. No graph or entrance connection results from this comparison.
    const diagnostic = record.id==="17492172"?"node:3404904818":"node:9958202193";
    const point = record.id==="10043389"?read("phase8/last_meter_validation.json").landmarks.sogang.nearbyReferencePoints
      .find(candidate=>String(candidate.id??candidate.osmNodeId??candidate.nodeId)==="9958202193"):null;
    const target = osm.find(known=>known.id===diagnostic)??(point?.position?{
      source:"osm_diagnostic",id:diagnostic,position:point.position,
    }:null);
    const result = target?comparePlaces(record,target):null;
    return {id:record.id,source:"phase3/kakao-landmark-references.json",matchStatus:result?.status??"unmatched",
      comparedOsmId:diagnostic,distanceMeters:result?.distanceMeters??null,mayChangeTopology:false};
  });
  return {dataSources:{seoul:bulk?bulkSource:null,cloud:cloud?cloudSource:null,
    osm:"sinchon_osm_expanded.json + phase8 targeted OSM snapshots",kakaoArchive:"phase3/kakao-landmark-references.json"},
    inventory:{seoulRecords:official.length,cloudLiveReturned:cloud?.returnedCount??null,cloudLicensedForComparison:cloudPlaces.length,
      namedOsmReferences:osm.length,kakaoArchivedReferences:archive.length},
    cloudLimitedLiveMatching:cloud?.matching??null,
    statusDefinitions:{confirmed:"Qualified source identifier agrees, no contradiction.",
      candidate:"Name and independent corroboration. Review required.",conflicting:"Identity or explicit access point details disagree.",
      unmatched:"Insufficient common identity evidence."},
    noAutoCreatedConnections:true,
    contexts:Object.fromEntries(Object.entries(contexts).map(([name,rows])=>[name,{summary:matchSummary(rows),
      rows:rows.filter(row=>row.status!=="unmatched")}])) ,probes,kakaoLive};
}

function assessment(checks,distances,originConnected,destinationConnected) {
  const result = assessRouteEvidence(checks,{originConnected,destinationConnected,allFactsVerified:false});
  const meters = distances.reduce((sum,d)=>sum+d,0);
  const unknownMeters = checks.reduce((sum,check,i)=>sum+(check.unresolved.length?distances[i]:0),0);
  return {...result,originConnected,destinationConnected,distanceEvaluatedMeters:meters,
    unknownMeters,unknownDistanceRatio:ratio(unknownMeters,meters),
    attributeCoverage:ratio(result.knownChecks,result.totalChecks),fieldVerified:false};
}

const limitsFor = profile => profile==="wheelchair"?{wheelchair:true,avoidSteps:true}:{};
function makeLocal(input,params) {
  const models = new Map();
  function profileModel(profile) {
    if (models.has(profile)) return models.get(profile);
    const limits = limitsFor(profile);
    const checks = new Map(input.edges.map(edge=>{
      const endpointTags = [input.nodes.get(edge.from)?.tags??{},input.nodes.get(edge.to)?.tags??{}];
      return [edge.id,checkPassage(factsFromEdge(edge,endpointTags),limits)];
    }));
    const edges = input.edges.filter(edge=>!checks.get(edge.id).failed.length);
    const model = createRoutingModel(input.nodes,edges,profile);
    const result = {checks,model};
    models.set(profile,result);
    return result;
  }
  const inputEdge = new Map(input.edges.map(edge=>[edge.id,edge]));
  function route(id,fromEntrances,toEntrances,profile) {
    const {checks,model} = profileModel(profile);
    const request = {id,from:fromEntrances[0]?.id??null,to:toEntrances[0]?.id??null,fromEntrances,toEntrances};
    const actual = model.compute(request,{...params,maxSnapCandidates:Math.max(1,fromEntrances.length,toEntrances.length)});
    if (actual.reason) return {generated:false,failure:actual.reason,elapsedMs:actual.ms,fromConnected:fromEntrances.length>0,
      toConnected:toEntrances.length>0,assessment:assessment([],[],false,false)};
    const result = assessment(actual.edgeIds.map(id=>checks.get(id)),actual.edgeIds.map(id=>inputEdge.get(id).distance),true,true);
    assert.equal(result.failed.length,0);
    return {generated:true,elapsedMs:actual.ms,distanceMeters:actual.distance,
      estimatedSeconds:Math.ceil(actual.distance/(profile==="wheelchair"?1:1.3)),
      usedEntranceIds:[actual.nodes[0],actual.nodes.at(-1)],source:"local_osm",
      edgeIds:actual.edgeIds,edgeCount:actual.edgeIds.length,assessment:result};
  }
  const checkWheelchairOnExistingRoute = ids=>{
    const {checks} = profileModel("wheelchair");
    return assessment(ids.map(id=>checks.get(id)),ids.map(id=>inputEdge.get(id).distance),true,true);
  };
  return {route,checkWheelchairOnExistingRoute};
}
function exactEntries(place) {
  return place.entrances.filter(entry=>entry.connectedGraphNodeId&&knownConnection.has(entry.connectionStatus)).map(entry=>({
    id:entry.connectedGraphNodeId,source:entry.source,priority:1,distance:0,
  }));
}

function serviceReplay(phase8,local) {
  const rows = phase8.rows.map(prior=>{
    const from = exactEntries(prior.origin),to = exactEntries(prior.destination);
    const walk = local.route(prior.id,from,to,"walk");
    const wheelchair = local.route(prior.id,from,to,"wheelchair");
    const requested = prior.profile==="wheelchair"?wheelchair:walk;
    const rejectedWalkForWheelchair = walk.generated&&!wheelchair.generated?
      local.checkWheelchairOnExistingRoute(walk.edgeIds):null;
    return {id:prior.id,category:prior.category,priorProfile:prior.profile,
      origin:prior.origin.placeName,destination:prior.destination.placeName,
      phase8:{ordinaryWalkFound:prior.ordinaryWalkFound,candidateProvided:prior.eligibleCandidate,
        fullEntranceConnection:prior.fullEntranceConnection,fieldVerified:false,
        requestedProfileUnknownRatio:prior.contextual?.unknownRatio??null},
      phase9:{walk,wheelchair,rejectedWalkForWheelchair,requestedProfile:prior.profile,requestedProfileCandidate:requested.generated,
        fullEntranceConnection:requested.generated&&requested.assessment.originConnected&&requested.assessment.destinationConnected,
        knownFailedIncluded:requested.assessment.failed.length},
      externalAttempted:false,sources:["phase8/service_benchmark_results.json","sinchon_osm_expanded.json"]};
  });
  assert.equal(rows.length,34);
  assert.equal(rows.filter(row=>row.phase8.candidateProvided).length,phase8.summary.integratedCandidates);
  return rows;
}

function externalSegment(segment,profile) {
  const provider = segment.providerEvidence, current = segment.evidence;
  return checkPassage({steps:[current.steps,provider?.steps],slope:[current.incline,provider?.incline],
    kerb:[current.kerb,provider?.kerb],width:[current.widthMeters,provider?.widthMeters],access:[current.access,provider?.access],
    wheelchair:segment.wheelchairStatus==="explicitly_blocked"?"no":segment.wheelchairStatus==="verified_local_tags"?"yes":null,
    surface:[current.surface,provider?.surface]},limitsFor(profile));
}

function recordedExternalMap() {
  const reviewed = read("phase7/route_candidate_validation.json").validated;
  return {map:new Map(reviewed.map(({odId,item})=>[odId+"/"+item.route.routeId,item])),reviewed};
}

function aeReplay(phase8,local) {
  const source = recordedExternalMap();
  const rows = phase8.rows.map(input=>({id:input.id,origin:input.origin.name,destination:input.destination.name,
    profiles:input.profiles.map(old=>{
      const profile = old.profile;
      const from = input.origin.node?[{id:input.origin.node,source:input.origin.source,priority:1,distance:0}]:[];
      const to = input.destination.node?[{id:input.destination.node,source:input.destination.source,priority:1,distance:0}]:[];
      const current = local.route(input.id,from,to,profile);
      const external = old.candidates.filter(candidate=>candidate.provider!=="core"&&candidate.provider!=="expanded").map(candidate=>{
        const record = source.map.get(input.id+"/"+candidate.id);
        assert(record?.eligible,"External replay must use real previously admitted geometry");
        const result = assessment(record.segments.map(segment=>externalSegment(segment,profile)),
          record.segments.map(segment=>segment.distanceMeters),knownConnection.has(candidate.originStatus),
          knownConnection.has(candidate.destinationStatus));
        return {id:candidate.id,provider:candidate.provider,recordedTimestamp:candidate.sourceTimestamp,
          distanceMeters:candidate.distanceMeters,durationSeconds:candidate.durationSeconds,
          lastMeterOrigin:candidate.originStatus,lastMeterDestination:candidate.destinationStatus,
          source:"phase7/live/provider_calls.json",knownEarlierRejects:record.reasons,assessment:result,
          preliminaryOnly:result.classification==="C"&&!result.failed.length};
      });
      const approvable = external.filter(item=>item.assessment.classification!=="C"&&!item.knownEarlierRejects.length);
      const approaches = external.filter(item=>item.preliminaryOnly&&!item.knownEarlierRejects.length);
      const recordedChosen = approvable.find(candidate=>candidate.id===old.recommendedId)??approvable[0]??null;
      return {profile,
        phase8:{candidateProvided:old.finalCandidateProvided,completeConnection:old.completeDocumentedEntranceConnection,
          recommendedId:old.recommendedId,externalSucceeded:old.externalSucceeded},
        phase9:{local:current,external,rejectedRecordedExternal:source.reviewed.filter(row=>row.odId===input.id&&
          row.profile===profile&&!row.item.eligible).map(({item})=>({id:item.route.routeId,reasons:item.reasons})),
          geometryCandidateGenerated:current.generated||approvable.length>0||approaches.length>0,
          endToEndCandidate:current.generated||approvable.length>0,
          partialApproachAvailable:approaches.length>0,
          classification:current.generated?current.assessment.classification:recordedChosen?.assessment.classification??"C",
          originStatus:old.originConnectionStatus,destinationStatus:old.destinationConnectionStatus,
          chosenId:current.generated?"local:"+input.id:recordedChosen?.id??null,
          knownFailuresIncluded:0,fieldVerified:false},
        providerLiveCallsThisRun:0,
      };
    })}));
  assert.equal(rows.length,5);
  return rows;
}

function compareBenchmarks(ae,service) {
  const profiles = ae.flatMap(row=>row.profiles);
  const walk = profiles.filter(row=>row.profile==="walk"),wheel = profiles.filter(row=>row.profile==="wheelchair");
  const phase9Rate = (list,predicate) => ({count:list.filter(predicate).length,denominator:list.length,
    rate:ratio(list.filter(predicate).length,list.length)});
  const serviceMode = profile=> phase9Rate(service,row=>row.phase9[profile].generated);
  const successfulWheel = service.filter(row=>row.phase9.wheelchair.generated);
  const assessChosen = row=>row.phase9.local.generated?row.phase9.local.assessment:
    row.phase9.external.find(item=>item.id===row.phase9.chosenId)?.assessment;
  const confirmedWheelApproaches = wheel.filter(row=>row.phase9.endToEndCandidate).map(assessChosen);
  return {definitions:{
    candidateGeometry:"Local exact route or previously successful external geometry without known violated constraints.",
    endToEnd:"Route plus evidence of both endpoint attachments. Partial provider approaches remain separate.",
    unknownDistance:"Distance with any required unknown/conflicting passage check. Distinct from Phase8 contextual completeness.",
  },ae:{phase8:{
    ordinaryCandidate:phase9Rate(walk,row=>row.phase8.candidateProvided),wheelchairCandidate:phase9Rate(wheel,row=>row.phase8.candidateProvided),
    fullEntranceLink:phase9Rate(walk,row=>row.phase8.completeConnection),fieldVerifiedWheelchair:0},
    phase9:{ordinaryGeometry:phase9Rate(walk,row=>row.phase9.geometryCandidateGenerated),
      wheelchairGeometry:phase9Rate(wheel,row=>row.phase9.geometryCandidateGenerated),
      ordinaryEndToEnd:phase9Rate(walk,row=>row.phase9.endToEndCandidate),
      wheelchairEndToEnd:phase9Rate(wheel,row=>row.phase9.endToEndCandidate),
      meanEndToEndWheelchairUnknownDistanceRatio:mean(confirmedWheelApproaches.map(item=>item.unknownDistanceRatio)),
      meanEndToEndWheelchairAttributeCoverage:mean(confirmedWheelApproaches.map(item=>item.attributeCoverage)),
      accessConfirmed:phase9Rate(wheel,row=>row.phase9.classification==="A"),fieldVerifiedWheelchair:0},
  },service:{
    phase8:{ordinaryWalkFound:phase9Rate(service,row=>row.phase8.ordinaryWalkFound),
      requestedProfileCandidates:phase9Rate(service,row=>row.phase8.candidateProvided),
      completeConnection:phase9Rate(service,row=>row.phase8.fullEntranceConnection),fieldVerifiedWheelchair:0,
      allRowsWereNotPreviouslyTestedWithWheelchairProfile:true},
    phase9:{ordinaryWalkFound:serviceMode("walk"),wheelchairCandidates:serviceMode("wheelchair"),
      requestedProfileCandidates:phase9Rate(service,row=>row.phase9.requestedProfileCandidate),
      completeConnection:phase9Rate(service,row=>row.phase9.fullEntranceConnection),
      accessConfirmed:phase9Rate(service,row=>row.phase9.wheelchair.assessment.classification==="A"),
      meanWheelchairUnknownDistanceRatio:mean(successfulWheel.map(row=>row.phase9.wheelchair.assessment.unknownDistanceRatio)),
      meanWheelchairAttributeCoverage:mean(successfulWheel.map(row=>row.phase9.wheelchair.assessment.attributeCoverage)),
      fieldVerifiedWheelchair:0},
  }};
}

export async function main({liveKakao=false}={}) {
  fs.mkdirSync(output,{recursive:true});
  const phase8Ae = read("phase8/ae_route_results.json"), phase8Service = read("phase8/service_benchmark_results.json");
  const input = loadInputs();
  const params = validateParameters(read("phase6/best_parameters.json").params);
  const local = makeLocal(input,params);
  const ae = aeReplay(phase8Ae,local),service = serviceReplay(phase8Service,local);
  const matching = await placeMatching(liveKakao);
  const baseline = Object.fromEntries(["phase8/ae_route_results.json","phase8/service_benchmark_results.json",
    "phase7/route_candidate_validation.json","phase6/best_parameters.json"].map(file=>
    [file,createHash("sha256").update(fs.readFileSync(path(file))).digest("hex")]));
  json(matchingFile,matching);
  json("phase9_route_assessment_results.json",{baseline,dataVersion:input.snapshot,ae,service,newGraphConnections:0,fieldVerifiedRoutes:0});
  const comparison = compareBenchmarks(ae,service);
  const cloud = optional(cloudSource);
  json("phase9_benchmark_comparison.json",{baseline,...comparison,
    matching:Object.fromEntries(Object.entries(matching.contexts).map(([key,value])=>[key,value.summary])),
    cloud:{status:cloud?.status??"not_recorded",httpStatus:cloud?.httpStatus??null,
      returnedCount:cloud?.returnedCount??null,accessibilityCount:cloud?.accessibilityCount??null,
      requestsAttempted:cloud?.requestsAttempted??null,successfulRequests:cloud?.successfulRequests??null,
      successRate:ratio(cloud?.successfulRequests??0,cloud?.requestsAttempted??0),
      measuredInMemoryMatches:cloud?.matching??null,routeCallsThisRun:0},
    kakao:{status:matching.kakaoLive.status,attempted:matching.kakaoLive.attempted,
      recordedSuccessful:matching.kakaoLive.success??null,successRate:ratio(matching.kakaoLive.success??0,matching.kakaoLive.attempted),
      executedDuringThisRun:matching.kakaoLive.executedDuringThisRun}});
  console.log(JSON.stringify({ae:comparison.ae,service:comparison.service,
    official:matching.inventory.seoulRecords,cloudEligible:matching.inventory.cloudLicensedForComparison,
    matchConfirmed:matching.contexts.seoulVsOsm.summary.classifications.confirmed??0},null,2));
}
if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  await main({liveKakao:process.argv.includes("--sample-kakao")});
