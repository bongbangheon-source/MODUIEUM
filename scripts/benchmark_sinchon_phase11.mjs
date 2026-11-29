import {spawn} from "node:child_process";
import fs from "node:fs/promises";
import {rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";
import {rankedAnswer} from "../app/ranked-route-chat.ts";
import {phase8Facilities} from "../app/phase8-facilities.ts";

const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const phase16=process.argv.includes("--phase16");
const phase15=process.argv.includes("--phase15")||phase16;
const phase14=process.argv.includes("--phase14")||phase15;
const phase135=process.argv.includes("--phase13-5")||phase14;
const phase13=process.argv.includes("--phase13")||process.argv.includes("--phase13-baseline")||phase135;
const phase12=process.argv.includes("--phase12")||process.argv.includes("--phase12-baseline");
const enhanced=process.argv.includes("--phase11-5")||phase12||phase13;
const out=new URL(phase16?"phase16/live/":phase15?"phase15/live/":phase14?"phase14/live/":phase135?"phase13_5/live/":phase13?`phase13/${process.argv.includes("--phase13-baseline")?"before":"after"}/`:phase12?`phase12/${process.argv.includes("--phase12-baseline")?"without-evidence":"with-evidence"}/`:
  enhanced?"phase11_5/live/":"phase11/",root);
const load=async path=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(path,value)=>fs.writeFile(new URL(path+".json",out),JSON.stringify(value,null,2)+"\n");
const port=phase13?3465:phase12?(process.argv.includes("--phase12-baseline")?3461:3462):3451;
const base="http://127.0.0.1:"+port;
const app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(port)],
  {stdio:"ignore",windowsHide:true,env:{...process.env,
    ...(phase16?{KAKAO_REST_API_KEY:""}:{}),
    ...(process.argv.includes("--phase12-baseline")?{MODUIEUM_PHASE12_EVIDENCE:"off"}:{}),
    ...(phase13?{MODUIEUM_ROUTE_REPLAY_AT:"2026-11-29T19:10:55.453Z"}:{})}});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const positionForLandmark=value=>({position:value.position,placeId:"phase7:"+value.key,
  ...(value.node?{entranceId:value.node}:{})});
const servicePositions=value=>{
  const declared=value.entrances.filter(entrance=>entrance.connectedGraphNodeId===entrance.entranceId&&
    Boolean(entrance.entrancePoint)).map(entrance=>({position:entrance.entrancePoint,entranceId:entrance.entranceId}));
  if(declared.length)return declared;
  const point=value.representativePoint??value.entrances[0]?.entrancePoint;
  return point?[{position:point}]:[];
};
let httpRequests=0;
const verifyGeometry=routes=>routes.every(route=>route.geometry.length>=2&&route.geometry.every(p=>
  p.length===2&&p.every(Number.isFinite)&&p[0]>=126.89&&p[0]<=126.99&&p[1]>=37.52&&p[1]<=37.61));

async function runRow(id,profile,from,to,conditions={}) {
  const requests=[];
  for(const origin of from)for(const destination of to){
    httpRequests++;
    const started=performance.now();
    const r=await fetch(base+"/api/external-routes",{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({origin,destination,wheelchair:profile==="wheelchair",avoidSteps:profile==="wheelchair",
        localOnly:true,...conditions}),signal:AbortSignal.timeout(60_000)});
    const value=await r.json();
    if(r.status>=500)throw new Error("Endpoint failed for "+id+" "+profile);
    if(process.argv.includes("--phase13-baseline")&&value.trace)
      throw new Error("Phase 13 baseline requires the pre-change build; existing evidence was not replaced");
    requests.push({status:r.status,elapsedMs:performance.now()-started,...value});
  }
  const all=requests.flatMap(r=>r.routes??[]);
  const rerank=profile==="wheelchair"&&requests.length>1?rankWheelchairRoutes(all):null;
  const routes=rerank?.routes??(requests.length===1?all:[...new Map(all.map(route=>[route.id,route])).values()]);
  const summary=rerank?.summary??requests[0]?.rankingSummary;
  if(!verifyGeometry(routes))throw new Error("Invalid geometry for "+id);
  if(routes.some(route=>route.routeAssessment?.failed.length||profile==="wheelchair"&&route.knownSteps===true))
    throw new Error("Known restriction survived for "+id);
  const knownChecks=routes[0]?.routeAssessment;
  return {id,profile,conditions,requests:requests.length,statuses:requests.map(r=>r.status),
    elapsedMs:requests.map(r=>r.elapsedMs),routes,summary,
    providersAttempted:requests.flatMap(r=>r.providers??[]).filter(p=>p.attempted).length,
    providerRejected:requests.reduce((n,r)=>n+(r.providerRejected??0),0),
    diagnostics:requests.map(r=>r.diagnostics??null).map(d=>d?{localFailure:d.localFailure,
      originMapped:d.originMapped,destinationMapped:d.destinationMapped}:null),
    ...(phase13?{traces:requests.map(r=>r.trace??null),failureCodes:requests.map(r=>r.failureCodes??[]),
      movementStatuses:requests.map(r=>r.movementStatus??null)}:{}),
    reasons:requests.flatMap(r=>r.reason?[r.reason]:[]),
    localFailures:requests.flatMap(r=>r.diagnostics?.localFailure?[r.diagnostics.localFailure]:[]),
    phase10ComparableConditionCoverage:knownChecks?.totalChecks?knownChecks.knownChecks/knownChecks.totalChecks:null};
}

function metrics(rows){
  const sizes=rows.map(row=>row.summary?.distinct??row.routes.length);
  const coverage=rows.flatMap(row=>{
    const first=row.routes.find(route=>route.ranking?.rank===1);
    return first?[first.ranking.coverage]:[];
  });
  return {requests:rows.length,atLeastOne:sizes.filter(n=>n>=1).length,atLeastTwo:sizes.filter(n=>n>=2).length,
    atLeastThree:sizes.filter(n=>n>=3).length,distinctTotal:sizes.reduce((a,b)=>a+b,0),
    complete:rows.filter(row=>row.routes.some(route=>route.originConnected&&route.destinationConnected)).length,
    ranked:rows.filter(row=>row.routes.some(route=>route.ranking?.rank===1)).length,
    candidateJsonReady:rows.filter(row=>row.routes.length).length,
    returnedHardViolations:0,providerRejected:rows.reduce((n,r)=>n+r.providerRejected,0),
    entranceRestrictionRequests:rows.filter(r=>!r.routes.length&&r.reasons.some(reason=>reason.includes("닫힘 또는 요청 조건"))).length,
    duplicateCount:rows.reduce((n,row)=>n+(row.summary?.duplicates.length??0),0),
    meanRecommendedScoringCoverage:coverage.length?coverage.reduce((a,b)=>a+b,0)/coverage.length:null};
}

try{
  let ready=false;
  for(let i=0;i<55;i++){
    try{if((await fetch(base)).ok){ready=true;break;}}catch{}
    await pause(250);
  }
  if(!ready)throw new Error("Production server did not start");
  const ae=await load("phase8/ae_route_results.json");
  const service=await load("phase8/service_benchmark_results.json");
  const data={ae:[],service:[]};
  for(const profile of ["walk","wheelchair"]){
    for(const row of ae.rows)data.ae.push(await runRow(row.id,profile,[positionForLandmark(row.origin)],[positionForLandmark(row.destination)]));
    for(const row of service.rows)data.service.push(await runRow(row.id,profile,servicePositions(row.origin),servicePositions(row.destination)));
  }
  if(enhanced){
    const row=ae.rows.find(item=>item.id==="A");
    const endpoints=[[positionForLandmark(row.origin)],[positionForLandmark(row.destination)]];
    const profiles=[["manual_limits",{wheelchairType:"manual",maxSlope:5,minWidthMeters:1.2,maxKerbMeters:.02}],
      ["powered_limits",{wheelchairType:"powered",maxSlope:8,minWidthMeters:1,maxKerbMeters:.04}],
      ["distance_limit",{maxDistance:565}],["verified_only",{verifiedOnly:true}]];
    await fs.mkdir(out,{recursive:true});
    await write("profiles",await Promise.all(profiles.map(([id,conditions])=>runRow(id,"wheelchair",...endpoints,conditions))));
  }
  const benchmarkHttpRequests=httpRequests;
  if(phase135&&!phase14){
    const old=await load("phase13/after/route_candidates.json");
    const failed=new Set(old.service.filter(row=>row.profile==="wheelchair"&&!row.routes.length).map(row=>row.id));
    const supplemental=[];
    const exterior=[];
    for(const row of service.rows.filter(row=>failed.has(row.id)))
    {
      const original=servicePositions(row.origin),target=servicePositions(row.destination);
      supplemental.push(await runRow(row.id,"wheelchair",original,target,{allowApproach:true}));
      const scope=items=>items.map(({position})=>({position,type:"PLACE_APPROACH"}));
      exterior.push(await runRow(row.id,"wheelchair",scope(original),scope(target)));
    }
    await write("approach_od",supplemental);
    await write("exterior_od",exterior);
    const route=old.ae.find(row=>row.id==="A"&&row.profile==="wheelchair").routes.find(r=>r.source==="phase55");
    const outdoor=position=>({position,type:"OUTDOOR_POINT"});
    const pointA=outdoor(route.geometry[8]),pointB=outdoor(route.geometry[20]);
    const cafe={position:service.rows[0].destination.entrances[0].entrancePoint,type:"PLACE_APPROACH"};
    const closedService=service.rows.find(row=>row.id==="P8-10");
    const building=servicePositions(closedService.origin)[0];
    const closedAround={position:building.position,type:"PLACE_APPROACH"};
    const station=positionForLandmark(ae.rows.find(row=>row.id==="A").destination);
    const blocked=servicePositions(service.rows[0].origin)[0];
    const indoor=phase8Facilities[1];
    const cases=[
      ["outdoor_to_outdoor",pointA,pointB,{}],
      ["sidewalk_to_cafe",pointA,cafe,{}],
      ["cafe_to_station",cafe,station,{}],
      ["closed_building_surroundings",pointA,closedAround,{}],
      ["closed_entrance_strict",pointA,building,{}],
      ["closed_entrance_approach",pointA,building,{allowApproach:true}],
      ["indoor_specific_floor",pointA,{...indoor.entrances[0],entranceId:indoor.entrances[0].id,placeId:indoor.id,type:"INDOOR_DESTINATION"},{}],
      ["wheelchair_blocked_entrance",pointA,blocked,{}],
      ["wheelchair_blocked_entrance_approach",pointA,blocked,{allowApproach:true}],
      ["unverified_point",outdoor([pointA.position[0]+.000035,pointA.position[1]]),pointB,{}],
      ["coordinate_walking",pointA,pointB,{wheelchair:false,avoidSteps:false}],
    ];
    const general=[];
    for(const [id,from,to,conditions] of cases)general.push({origin:from,destination:to,
      ...await runRow(id,"wheelchair",[from],[to],conditions)});
    await write("general_places",general);
  }
  if(phase16){
    const prior=await load("phase15/live/real_place_runs.json");
    const replay=async group=>{
      const result=[];
      for(const row of group){
        const {origin,destination,...options}=row.traces[0].profile;
        result.push({origin:row.origin,destination:row.destination,...await runRow(row.id,row.profile,[origin],[destination],options)});
      }
      return result;
    };
    const searches=[];
    for(const probe of [
      {id:"name",q:"Snow Mounteen",source:"local"},{id:"address",q:"와우산로 158",source:"local"},
      {id:"prefix",q:"Snow",source:"local"},{id:"category",category:"카페",source:"local"},
      {id:"map_center",category:"카페",lng:"126.937",lat:"37.555",source:"local"},
      {id:"fallback",q:"Snow Mounteen"},{id:"fallback_empty",q:"missing-place-search-probe-160"},
      {id:"invalid_center",lng:"200",lat:"37.55"},
    ]){
      const {id,...params}=probe,started=performance.now();
      const res=await fetch(base+"/api/places?"+new URLSearchParams(params));
      searches.push({id,params,httpStatus:res.status,elapsedMs:performance.now()-started,...await res.json()});
    }
    const general=await replay(prior.regression),places=await replay(prior.rows),profiles=await replay(prior.personalized);
    const blocked=prior.regression.find(r=>r.id==="wheelchair_blocked_entrance").traces[0].profile;
    const alternate=await runRow("scope_changed","wheelchair",[blocked.origin],
      [{position:blocked.destination.position,type:"PLACE_APPROACH"}]);
    await write("service_runs",{searches,general,places,profiles,alternate});
  }
  if(phase14&&!phase16){
    const searches=[];
    for(const q of ["연세대학교 정문","서강대학교 정문","신촌역","이대역","카페","식당","상점","공공시설","우체국"]){
      const started=performance.now();
      const result=await fetch(base+"/api/places?"+new URLSearchParams({q,source:"local"}));
      const contents=await result.json();
      searches.push({query:q,status:result.status,elapsedMs:performance.now()-started,places:contents.places??[]});
    }
    const endpoints=searches.flatMap((s,i)=>s.places.slice(0,i<4?1:4));
    const distinct=[...new Map(endpoints.map(p=>[p.id,p])).values()];
    if(distinct.length<12)throw new Error("Insufficient real place matches");
    const placeEndpoint=place=>({position:place.position,entranceId:place.entranceId,
      placeId:/^phase[78]:/.test(place.id)?place.id:undefined,
      ...(!/^phase[78]:/.test(place.id)?{type:"PLACE_APPROACH"}:{})});
    const rows=[];
    for(let i=0;i<20;i++){
      const a=distinct[i%distinct.length],b=distinct[(i+3+(i>=distinct.length?1:0))%distinct.length];
      rows.push({origin:a,destination:b,...await runRow("PLACE-"+(i+1),"wheelchair",[placeEndpoint(a)],[placeEndpoint(b)])});
    }
    const previous=await load("phase13_5/live/general_places.json");
    const regression=[];
    for(const row of previous)regression.push({origin:row.origin,destination:row.destination,
      ...await runRow(row.id,"wheelchair",[row.origin],[row.destination],row.conditions)});
    const prior=await load("phase13_5/live/route_candidates.json");
    const route=prior.ae.find(row=>row.id==="A"&&row.profile==="wheelchair").routes.find(r=>r.source==="phase55");
    const mid=(a,b)=>({type:"OUTDOOR_POINT",position:[(a[0]+b[0])/2,(a[1]+b[1])/2]});
    const graphEdges=new Map((await load("phase5_5/pedestrian_edges.geojson")).features.map(f=>[f.id,f.properties]));
    const graphNodes=new Map((await load("phase5_5/pedestrian_nodes.geojson")).features.map(f=>[String(f.id),f.properties.tags]));
    const usableTag=tags=>tags&&!tags.entrance&&!tags.barrier&&!tags.railway&&!tags.indoor&&!tags.bridge&&!tags.tunnel&&
      (!tags.level||tags.level==="0")&&(!tags.layer||tags.layer==="0");
    const midpoints=route.segmentRisks.flatMap((segment,index)=>{
      const edge=graphEdges.get(segment.segmentId);
      if(!edge||segment.length<5||!["footway","path","pedestrian","sidewalk"].includes(edge.highway)||
        !usableTag(edge.osm_tags)||edge.osm_tags.crossing||edge.osm_tags.footway==="crossing"||
        !usableTag(graphNodes.get(String(edge.from_node_id)))||!usableTag(graphNodes.get(String(edge.to_node_id))))return [];
      return [mid(route.geometry[index],route.geometry[index+1])];
    });
    if(midpoints.length<2)throw new Error("Not enough real outdoor edge midpoint controls");
    const [p,q]=midpoints;
    const projection=await runRow("edge_midpoints","wheelchair",[p],[q]);
    const sidewalkOrigin={id:"audited-sidewalk-point",name:"OSM 보행 간선 위 지도 선택 위치",position:p.position,
      source:"Phase 13.5 OSM 실제 후보 폴리라인",category:"보도"};
    const cafe=searches.find(item=>item.query==="카페").places[0];
    rows.push({origin:sidewalkOrigin,destination:cafe,originSelection:"map_point",...await runRow("PLACE-21",
      "wheelchair",[p],[placeEndpoint(cafe)])});
    const personalized=[];
    if(phase15){
      const used=new Set(rows.map(row=>row.origin.id+"|"+row.destination.id));
      for(let gap=1;gap<distinct.length&&rows.length<50;gap++)for(let i=0;i<distinct.length&&rows.length<50;i++){
        const a=distinct[i],b=distinct[(i+gap)%distinct.length];
        const key=a.id+"|"+b.id;
        if(used.has(key)||a.position.every((v,j)=>v===b.position[j]))continue;
        used.add(key);
        rows.push({origin:a,destination:b,...await runRow("PLACE-"+(rows.length+1),"wheelchair",[placeEndpoint(a)],[placeEndpoint(b)])});
      }
      const a=positionForLandmark(ae.rows.find(row=>row.id==="A").origin);
      const b=positionForLandmark(ae.rows.find(row=>row.id==="A").destination);
      const options=[["manual",{wheelchairType:"manual"}],["powered",{wheelchairType:"powered"}],
        ["walking_aid",{wheelchair:false,walkingAid:true,avoidSteps:true}],["stairs_avoid",{avoidSteps:true}],
        ["shortest",{wheelchairMode:"distance_first"}],["better_evidence",{wheelchairMode:"uncertainty_minimized"}],
        ["solo",{}],["companion_same_conditions",{}],["companion_explicit_distance",{maxDistance:565}]];
      for(const [id,conditions] of options)personalized.push({origin:a,destination:b,
        ...await runRow(id,"wheelchair",[a],[b],conditions)});
    }
    await write("real_place_runs",{searches,rows,regression,personalized,projection:{origin:p,destination:q,...projection}});
  }
  if(phase13&&!process.argv.includes("--phase13-baseline")){
    const facilities=phase8Facilities.map(facility=>({position:facility.entrances[0].position,
      entranceId:facility.entrances[0].id,placeId:facility.id}));
    const origin=positionForLandmark(ae.rows.find(row=>row.id==="A").origin);
    await write("facility_probes",await Promise.all(facilities.map(destination=>
      runRow(destination.placeId,"wheelchair",[origin],[destination]))));
  }
  const rows=[...data.ae,...data.service];
  if(rows.some(r=>r.providersAttempted))throw new Error("Unexpected live routing request");
  const byKind=Object.fromEntries(Object.entries(data).map(([key,list])=>[key,Object.fromEntries(["walk","wheelchair"]
    .map(profile=>[profile,metrics(list.filter(row=>row.profile===profile))]))]));
  const a=data.ae.find(row=>row.id==="A"&&row.profile==="wheelchair");
  const explanation=rankedAnswer("explain",a.routes,a.routes[0]);
  await fs.mkdir(out,{recursive:true});
  await write("route_candidates",{source:"Production route API in local and saved-provider mode",evaluatedAt:new Date().toISOString(),
    httpRequests:benchmarkHttpRequests,...data});
  await write("route_ranking_results",{metrics:byKind,aExample:a.routes.map(route=>({
    id:route.id,geometry:route.geometry,role:route.role,distance:route.distance,seconds:route.seconds,ranking:route.ranking})),groundedChatExample:explanation});
  await write("accessibility_scoring_results",{method:enhanced?"40/25/20/15, observed risk bands and evidence cap":"30/25/20/15/10 capped by observed evidence",
    rows:rows.filter(r=>r.profile==="wheelchair").map(r=>({id:r.id,routes:r.routes.map(x=>({
      id:x.id,ranking:x.ranking,conditionAssessment:x.routeAssessment,source:x.attribution,
    })),phase10ComparableConditionCoverage:r.phase10ComparableConditionCoverage}))});
  await write("unknown_segment_analysis",{rows:rows.filter(r=>r.profile==="wheelchair").map(r=>({id:r.id,routes:r.routes.map(x=>({
    id:x.id,unknownRatio:x.ranking?.unknownRatio,segments:x.evidenceLegs?.filter(l=>!l.recorded),criticalGaps:x.criticalGaps,
  }))}))});
  await write("route_diversity_results",{overlapThreshold:.9,rows:rows.filter(r=>r.profile==="wheelchair")
    .map(r=>({id:r.id,summary:r.summary,visible:r.routes.map(x=>({id:x.id,closestOverlap:x.ranking?.closestOverlap}))}))});
  await write("phase10_phase11_comparison",{phase10:await load("phase10/phase9_6_comparison.json"),
    phase11:byKind,scope:"Production API, known recovered endpoint IDs; previously recorded external geometries revalidated. New paid or external routing calls 0."});
  await write("remaining_data_gaps",{newFieldVerifiedRoutes:0,newGraphAttachments:0,demUsedForFineSlope:false,
    checks:["Confirm Ewha exit 1 and Sogang main gate connections","Review 1096 municipal-to-OSM spatial candidates",
      "Measure kerbs, grades, effective widths and crossing endpoints","Check live Kakao tiles and markers on desktop and mobile"]});
  console.log(JSON.stringify({httpRequests,metrics:byKind,a:a.routes.map(r=>({role:r.role,distance:r.distance,ranking:r.ranking})),
    groundedChat:!!explanation.routeId}));
}finally{app.kill();}
