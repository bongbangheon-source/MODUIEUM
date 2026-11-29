import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";

const base = new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const out = new URL("phase8/",base);
const read = path => JSON.parse(readFileSync(new URL(path,base),"utf8").replace(/^\uFEFF/,""));
const optional = path => existsSync(new URL(path,base)) ? read(path) : null;
const write = (path,data) => writeFileSync(new URL(path,out),JSON.stringify(data,null,2)+"\n","utf8");
const writeText = (path,data) => writeFileSync(new URL(path,out),data,"utf8");
const osmLicense = "https://www.openstreetmap.org/copyright";
const mapSource = "https://new-cms.sogang.ac.kr/bbs/history/2474/109470/download.do";
const attribution = "© OpenStreetMap contributors (ODbL) | external geometry: Valhalla/FOSSGIS when labelled";
const wgs84 = {crs:"WGS84",coordinateOrder:"longitude,latitude",coordinateUnit:"degree",distanceUnit:"m"};
const blockedValues = new Set(["no","private","customers","delivery","destination","permit","use_sidepath",
  "conditional_review","prohibited","restricted"]);
const blocked = (tags={}) => blockedValues.has(tags.foot??tags.access) || tags.locked === "yes" ||
  Boolean(tags["foot:conditional"]||tags["access:conditional"]);
const safeWay = new Set(["footway","path","pedestrian","steps","living_street","corridor","cycleway","service"]);
const roadCenter = new Set(["residential","service","primary","secondary","tertiary","unclassified",
  "trunk","primary_link","secondary_link","tertiary_link","trunk_link"]);
const tagsNear = new Set(["entrance","wheelchair","kerb","kerb:height","incline","surface","smoothness",
  "width","barrier","crossing","ramp","level","layer","access","foot","opening_hours","oneway:foot",
  "foot:conditional","access:conditional","wheelchair:conditional","step_count","bridge","tunnel"]);
const officialEwha = "https://api.openstreetmap.org/api/0.6/node/3404904818/ways.json";
const position = node => [node.lon,node.lat];
const point = coordinates => coordinates ? {type:"Point",coordinates} : null;
const feature = (id,geometry,properties) => ({type:"Feature",id,geometry,properties});
const layer = features => ({type:"FeatureCollection",attribution,...wgs84,features});
const csv = rows => {
  const columns = [...new Set(rows.flatMap(row=>Object.keys(row)))];
  const encode = value => '"'+String(value==null?"":typeof value==="object"?JSON.stringify(value):value).replace(/"/g,'""')+'"';
  return columns.join(",")+"\n"+rows.map(row=>columns.map(key=>encode(row[key])).join(",")).join("\n")+"\n";
};
const rad = Math.PI/180;
const meters = (a,b) => {
  const h = Math.sin((a[1]-b[1])*rad/2)**2 +
    Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((a[0]-b[0])*rad/2)**2;
  return 12742017.6*Math.asin(Math.sqrt(Math.min(1,h)));
};
const nearest = (coordinates,nodes,limit=5) => [...nodes].map(([id,pos])=>({id,position:pos,distanceMeters:meters(coordinates,pos)}))
  .sort((a,b)=>a.distanceMeters-b.distanceMeters||a.id.localeCompare(b.id)).slice(0,limit);

function osmSources(snapshot) {
  const downloaded = optional("phase8/osm/manifest.json") ?? [];
  const available = [];
  for (const row of downloaded) {
    if (row.httpStatus!=="200" || !row.file) continue;
    const file = new URL("osm/"+row.file,out);
    const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
    assert.equal(hash,row.sha256,"OSM response hash mismatch");
    const body=read("phase8/osm/"+row.file);
    assert(Array.isArray(body.elements) && !body.remark,"Only complete OSM responses can enter the audit");
    const stats = {};
    for (const element of body.elements) stats[element.type]=(stats[element.type]??0)+1;
    available.push({...row,stats,elements:body.elements});
  }
  const nodeSources=new Map(), waySources=new Map(), objects=new Map();
  for (const item of snapshot.elements) objects.set(item.type+":"+item.id,item);
  const nodes=new Map(snapshot.elements.filter(x=>x.type==="node").map(x=>[String(x.id),x]));
  const ways = new Map(snapshot.elements.filter(x=>x.type==="way").map(x=>[String(x.id),x]));
  const differences={newIds:{node:0,way:0,relation:0},changedVersions:{node:0,way:0,relation:0},
    newPedestrianWayIds:[],changedPedestrianWayIds:[]};
  const compared=new Set();
  for (const source of available) {
    for (const item of source.elements) {
      const id=String(item.id), key=item.type+":"+id, old=objects.get(key);
      if (!compared.has(key)) {
        compared.add(key);
        if (!old) differences.newIds[item.type]++;
        else if (item.version>old.version) differences.changedVersions[item.type]++;
        if (item.type==="way" && safeWay.has(item.tags?.highway)) {
          if (!old) differences.newPedestrianWayIds.push(id);
          else if (item.version>old.version) differences.changedPedestrianWayIds.push(id);
        }
      }
      if (item.type==="node" && (nodes.get(id)?.version ?? 0)<=item.version) {
        nodes.set(id,item);
        nodeSources.set(id,source);
      }
      if (item.type==="way" && (ways.get(id)?.version ?? 0)<=item.version) {
        ways.set(id,item);
        waySources.set(id,source);
      }
    }
  }
  return {nodes,ways,nodeSources,waySources,available,differences};
}

function facts(tags,highway=null) {
  const list=Object.fromEntries(Object.entries(tags??{}).filter(([key])=>tagsNear.has(key)));
  if (highway==="steps") list.steps=true;
  if (highway==="elevator") list.elevator=true;
  if (highway==="crossing" || tags?.footway==="crossing") list.crossing ??= true;
  return list;
}

function provenance(kind,id,item,source,dataVersion) {
  const url = "https://www.openstreetmap.org/"+kind+"/"+id;
  return {sourceId:"osm-"+kind+":"+id,sourceType:"osm",sourceUrl:url,license:osmLicense,
    observedAt:null,collectedAt:source?.collectedAt??dataVersion,lastUpdatedAt:item?.timestamp??null,
    evidenceLevel:"recorded_osm_tag",verificationMethod:"OSM tag or explicitly shared OSM node in saved snapshot",
    osmVersion:item?.version??null,sourceResponse:source?.file??"sinchon_osm_expanded.json"};
}

function snapRows(cases) {
  const snaps={yonsei:[],sinchon:[],ewha:[],sogang:[]};
  for (const od of cases) for (const provider of od.providers) for (const validated of provider.validated??[]) {
    for(const role of ["origin","destination"]) {
      const key=od[role].key;
      if (!snaps[key]) continue;
      const stored=validated.lastMeter[role], route=validated.route;
      const p=stored.providerSnappedPoint;
      snaps[key].push({odId:od.id,role,provider:provider.provider,profile:provider.profile,
        routeId:route.routeId,sourceTimestamp:route.sourceTimestamp,eligibleInPhase7:validated.eligible,
        userRequestedPoint:stored.userRequestedPoint,providerSnappedPoint:p,
        verifiedEntrancePoint:null,lastMeterConnectionStatus:"unknown",
        representativeToSnapMeters:p?meters(stored.userRequestedPoint,p):null,
        entranceToSnapMeters:null,phase7LastMeterStatus:stored.lastMeterConnectionStatus});
    }
  }
  return snaps;
}

const decision = {
  yonsei:{name:"연세대학교 정문",category:"university_gate",id:"5799952872",type:"campus_gate"},
  sinchon:{name:"신촌역 2호선 3번 출구",category:"station_exit",id:"3404915395",type:"subway_entrance"},
  ewha:{name:"이대역 2호선 1번 출구",category:"station_exit",id:"3404904818",type:"subway_entrance"},
  sogang:{name:"서강대학교 정문",category:"university_gate",id:null,type:"official_gate_unmapped"},
};

function landmarks(cases, graphNodes, edges, osm, dataVersion, publicObservations) {
  const inputByKey=new Map(cases.flatMap(od=>[[od.origin.key,od.origin],[od.destination.key,od.destination]]));
  const near= snapRows(cases);
  const result={};
  const verified=[];
  const derived=[];
  const tagged=snapStationExits(osm);
  for (const [key,d] of Object.entries(decision)) {
    const input=inputByKey.get(key);
    const {position:representativePoint,source}=input;
    const tag= d.id ? osm.nodes.get(d.id) : null;
    const sourceRecord=tag ? provenance("node",d.id,tag,osm.nodeSources.get(d.id),dataVersion) :
      {sourceId:"sogang-official-campus-map-1",sourceType:"official_campus_map",sourceUrl:mapSource,license:null,
        observedAt:null,collectedAt:null,lastUpdatedAt:null,evidenceLevel:"identity_only",
        verificationMethod:"Official label 1 identifies the main gate; no surveyed coordinates or accessible connector"};
    const place={placeId:"phase7:"+key,placeName:d.name,placeCategory:d.category,representativePoint,
      source,sourceTimestamp:tag?.timestamp??null};
    const existing=edges.filter(f=>[f.properties.from_node_id,f.properties.to_node_id].map(String).includes(d.id))
      .filter(f=>f.properties.walking_admission==="permitted"&&!blocked(f.properties.osm_tags)&&
        !blockedValues.has(f.properties.pedestrian_access)&&f.properties.verification_status!=="rejected");
    const topologyAgrees=existing.every(f=>osm.ways.get(String(f.properties.osm_way_id))?.nodes?.some(n=>String(n)===d.id));
    const incident = d.id ? [...osm.ways.values()].filter(w=>w.nodes?.some(n=>String(n)===d.id)) : [];
    const routeConnected=Boolean(tag && graphNodes.has(d.id) && existing.length>0 && topologyAgrees && !blocked(tag.tags) &&
      meters(position(tag),graphNodes.get(d.id)) < .05);
    const entranceId=d.id??"official:sogang-map-marker-1";
    const entrancePoint=tag?position(tag):null;
    const entrance={entranceId,placeId:place.placeId,entranceName:d.name,entrancePoint,entranceType:d.type,
      pedestrianAccess:tag?.tags?.foot??tag?.tags?.access??"unknown",
      wheelchairAccessibility:tag?.tags?.wheelchair??"unknown",width:tag?.tags?.width??null,
      ramp:tag?.tags?.ramp??null,level:tag?.tags?.level??null,openingHours:tag?.tags?.opening_hours??null,
      source:sourceRecord,verificationStatus:tag?"osm_entrance_position":"official_identity_only"};
    const status=routeConnected?"verified_osm_topology":entrancePoint&&incident.length===0?"disconnected":
      entrancePoint?"candidate_connection":"unknown";
    const connectionEvidence={method:routeConnected?"Exact entrance node ID on admitted existing OSM way":"No verified entry into the admitted graph",
      osmNodeId:d.id,incidentOsmWayIds:incident.map(w=>String(w.id)),admittedIncidentEdgeIds:existing.map(f=>String(f.id)),
      latestParentWayCount:key==="ewha"?osm.available.find(s=>s.name==="ewha_exit_ways")?.elements.length??null:null,
      level:entrance.level,fieldSurvey:false,source:sourceRecord};
    const connection={entranceId,connectedGraphNodeId:routeConnected?d.id:null,
      connectorGeometry:null,connectorDistance:routeConnected?0:null,connectionStatus:status,
      accessibilityStatus:"unknown",connectionEvidence,newGraphEdge:false};
    if (routeConnected) {
      verified.push(feature(entranceId,point(entrancePoint),{
        entranceId,placeId:place.placeId,connectedGraphNodeId:d.id,connectionStatus:status,
        accessibilityStatus:"unknown",existingBaseline:true,admittedNewConnection:false,connectionEvidence,
      }));
    }
    const closest = nearest(representativePoint,graphNodes);
    const nearbyReferencePoints = closest.map(n=>({...n,pointRole:"diagnostic_nearest_graph_node",routingEligibleAsEntrance:false}));
    if (key==="sogang" && graphNodes.has("9958202193")) nearbyReferencePoints.unshift({
      id:"9958202193",position:graphNodes.get("9958202193"),distanceMeters:meters(representativePoint,graphNodes.get("9958202193")),
      pointRole:"diagnostic_approach_not_main_gate",routingEligibleAsEntrance:false,
    });
    if(key==="ewha"&&graphNodes.has("13891755868")) nearbyReferencePoints.unshift({
      id:"13891755868",position:graphNodes.get("13891755868"),distanceMeters:meters(representativePoint,graphNodes.get("13891755868")),
      pointRole:"previous_diagnostic_candidate_not_exit",routingEligibleAsEntrance:false,
    });
    const snaps=near[key].map(item=>{
      const distance=item.providerSnappedPoint&&entrancePoint?meters(item.providerSnappedPoint,entrancePoint):null;
      return {...item,verifiedEntrancePoint:entrancePoint,entranceToSnapMeters:distance,
        lastMeterConnectionStatus:routeConnected&&distance!==null&&distance<=.25?"verified_osm_topology":
          status==="disconnected"?"disconnected":"unknown"};
    });
    const otherPlaceNames={ewha:/^(이대역|이대)(?:$|[\s(])/,sinchon:/^신촌역(?:$|[\s(])/,
      sogang:/^서강대(?:학교)?(?:$|[\s(])/,yonsei:/^연세대(?:학교)?(?:$|[\s(])/};
    const publicEvidenceRefs=publicObservations.filter(obs=>otherPlaceNames[key].test(obs.placeName??"")||obs.placeKey===key)
      .map(obs=>({id:obs.id,placeName:obs.placeName,sourceId:obs.sourceId,sourceUrl:obs.sourceUrl,facilityScope:obs.facilityScope??null,
        property:obs.property,value:obs.value,unit:obs.unit,connectionEvidence:false}));
    result[key]={place,entrances:[entrance],connections:[connection],
      nearbyReferencePoints:nearbyReferencePoints.filter((ref,index,all)=>all.findIndex(other=>other.id===ref.id)===index),
      providerSnaps:snaps,publicEvidenceRefs};
    derived.push(feature(entranceId,point(entrancePoint),{...entrance,connectionStatus:status,pointRole:"entrance"}));
    derived.push(feature(place.placeId,point(representativePoint),{...place,pointRole:"representative_point"}));
  }
  // Other named station exits have their own place identities and cannot replace a requested exit.
  const station=osm.nodes.get("5937884696");
  const stationGroup=station?{
    place:{placeId:"osm:station:ewha",placeName:"이대역 2호선",placeCategory:"subway_station",
      representativePoint:position(station),source:"https://www.openstreetmap.org/node/5937884696",
      sourceTimestamp:station.timestamp??null},
    entranceIds:[decision.ewha.id,...tagged.map(n=>String(n.id))],
    substitutionPolicy:"An exact requested exit never inherits a different exit's evidence.",
  }:null;
  if (stationGroup) derived.push(feature(stationGroup.place.placeId,point(stationGroup.place.representativePoint),
    {...stationGroup.place,pointRole:"station_representative_point",entranceIds:stationGroup.entranceIds}));
  for (const tag of tagged) {
    const id=String(tag.id), key=tag.tags.description;
    derived.push(feature(id,point(position(tag)),{entranceId:id,placeId:"osm:station:ewha",entranceName:key,
      entrancePoint:position(tag),entranceType:"alternative_station_exit_inventory",
      pedestrianAccess:tag.tags.foot??tag.tags.access??"unknown",wheelchairAccessibility:tag.tags.wheelchair??"unknown",
      source:provenance("node",id,tag,osm.nodeSources.get(id),dataVersion),
      connectionStatus:"candidate_connection",pointRole:"other_station_exit",routingEligibleAsEntrance:false}));
  }
  return {result,verified,derived,stationGroup};
}

function snapStationExits(osm) {
  return [...osm.nodes.values()].filter(n=>n.tags?.railway==="subway_entrance" &&
    /^(이대역\s*[2-6]번)/.test(n.tags.description??"")).sort((a,b)=>a.id-b.id);
}

function createWayIndex(osm,graphEdges) {
  const active=new Set(graphEdges.map(f=>String(f.id)));
  const tile=.00025, grid=new Map();
  for (const [id,way] of osm.ways) {
    if (!way.nodes || !way.tags || !way.tags.highway&&way.tags.barrier===undefined) continue;
    const coords=way.geometry?.map(position)??way.nodes.map(n=>{
      const node=osm.nodes.get(String(n));
      return node?position(node):null;
    });
    for (let index=0;index+1<coords.length;index++) {
      const [a,b]=coords.slice(index,index+2);
      if (!a?.every(Number.isFinite)||!b?.every(Number.isFinite)) continue;
      const [x0,x1]=[a[0],b[0]].sort((x,y)=>x-y).map(n=>Math.floor(n/tile));
      const [y0,y1]=[a[1],b[1]].sort((x,y)=>x-y).map(n=>Math.floor(n/tile));
      if ((x1-x0+1)*(y1-y0+1)>64) continue;
      const segment={id,edgeId:id+":"+index,a,b,tags:way.tags,active:active.has(id+":"+index)};
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
        const key=x+":"+y;
        if (grid.has(key)) grid.get(key).push(segment); else grid.set(key,[segment]);
      }
    }
  }
  return (coordinates)=>{
    const x=Math.floor(coordinates[0]/tile), y=Math.floor(coordinates[1]/tile);
    const found=new Set();
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)
      for(const segment of grid.get(i+":"+j)??[]) found.add(segment);
    return found;
  };
}

function samples(coords) {
  const list=[];
  for (let i=1;i<coords.length;i++) {
    const a=coords[i-1], b=coords[i], length=meters(a,b), n=Math.ceil(length/8);
    for(let j=0;j<n;j++){
      const t=(j+.5)/n;
      list.push({point:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],bearing:[(b[0]-a[0])*88000,(b[1]-a[1])*111195],
        weight:length/n});
    }
  }
  return list;
}

function matchToSample(sample,segment) {
  const [lon,lat]=sample.point;
  const ax=(segment.a[0]-lon)*88000, ay=(segment.a[1]-lat)*111195;
  const [dx,dy]=[(segment.b[0]-segment.a[0])*88000,(segment.b[1]-segment.a[1])*111195];
  const sq=dx**2+dy**2;
  if (sq===0) return null;
  const t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/sq));
  const offset=Math.hypot(ax+dx*t,ay+dy*t);
  const dot=Math.abs((dx*sample.bearing[0]+dy*sample.bearing[1])/Math.sqrt(sq)/Math.hypot(...sample.bearing));
  return offset<=12 ? {...segment,offset,dot} : null;
}

const measurement = (item,key) => Object.entries(facts(item.tags,item.tags?.highway)).map(([property,value])=>({
  id:key+":"+property,subjectId:key,property,value,
  unit:property==="incline" && String(value).endsWith("%")?"percent":
    ["kerb:height","width"].includes(property)&&/^\d+(\.\d+)?(\s*m)?$/.test(value)?"m (OSM tag)":
      property==="step_count"?"count":null,
}));

function closestEvidence(records,wayIndex) {
  const count= {};
  const ids = new Map();
  const add=(category,weight)=>{count[category]=(count[category]??0)+weight;};
  let total=0;
  for (const sample of records) {
    total+=sample.weight;
    const candidates=[...wayIndex(sample.point)].flatMap(item=>{
      const match=matchToSample(sample,item);
      return match?[match]:[];
    }).sort((a,b)=>a.offset-b.offset||a.id.localeCompare(b.id));
    const counted=new Set();
    for (const hit of candidates.slice(0,5)) {
      const entry=ids.get(hit.id)??{osmWayId:hit.id,highway:hit.tags.highway??null,
        footway:hit.tags.footway??null,sidewalk:hit.tags.sidewalk??null,foot:hit.tags.foot??null,access:hit.tags.access??null,
        layer:hit.tags.layer??null,bridge:hit.tags.bridge??null,tunnel:hit.tags.tunnel??null,activeInPhase55:false,
        minOffsetMeters:Infinity,alignedProbeMeters:0,sourceUrl:"https://www.openstreetmap.org/way/"+hit.id};
      entry.minOffsetMeters=Math.min(entry.minOffsetMeters,hit.offset);
      entry.activeInPhase55 ||= hit.active;
      if (hit.dot>=.93&&!counted.has(hit.id)) {
        entry.alignedProbeMeters+=sample.weight;
        counted.add(hit.id);
      }
      ids.set(hit.id,entry);
    }
    const aligned=candidates.filter(hit=>hit.dot>=.93&&hit.offset<=5);
    const first=aligned[0], sidewalk=candidates.find(hit=>hit.tags.footway==="sidewalk"&&hit.dot>=.93);
    if(first && blocked(first.tags)) add("restricted",sample.weight);
    if(first && roadCenter.has(first.tags.highway)) add("centerline",sample.weight);
    if(first && !first.active && safeWay.has(first.tags.highway)) add("excludedOrMissing",sample.weight);
    if(first?.active) add("mapped",sample.weight);
    if(sidewalk && sidewalk.offset>1.25) add("parallelSidewalk",sample.weight);
    if(candidates.some(hit=>hit.offset<=7&&hit.tags.footway==="crossing")) add("nearCrossing",sample.weight);
    if(candidates.some(hit=>hit.offset<=5&&(hit.tags.bridge&&hit.tags.bridge!=="no"||hit.tags.tunnel&&hit.tags.tunnel!=="no"||
      hit.tags.layer&&hit.tags.layer!=="0"))) add("nearGradeFeature",sample.weight);
  }
  const ratios=Object.fromEntries(["restricted","centerline","excludedOrMissing","mapped","parallelSidewalk",
    "nearCrossing","nearGradeFeature"].map(key=>[key,total?(count[key]??0)/total:0]));
  const nearby=[...ids.values()].sort((a,b)=>b.alignedProbeMeters-a.alignedProbeMeters||a.minOffsetMeters-b.minOffsetMeters)
    .slice(0,10).map(row=>({...row,minOffsetMeters:+row.minOffsetMeters.toFixed(2),alignedProbeMeters:+row.alignedProbeMeters.toFixed(1)}));
  return {ratios,nearby};
}

function reviewGaps(oldGaps,osm,graphEdges,sites) {
  const wayIndex=createWayIndex(osm,graphEdges);
  const allSnaps=Object.values(sites).flatMap(site=>site.providerSnaps.map(snap=>({...snap,placeId:site.place.placeId})));
  const reviewed=oldGaps.map(gap=>{
    const p=gap.properties, coords=gap.geometry.coordinates;
    const matched=closestEvidence(samples(coords),wayIndex);
    const r=matched.ratios;
    const lasting=allSnaps.filter(s=>s.routeId===p.routeId && s.odId===p.odId && s.providerSnappedPoint &&
      s.lastMeterConnectionStatus!=="verified_osm_topology").filter(s=>
      [coords[0],coords.at(-1)].some(c=>meters(c,s.providerSnappedPoint)<1.5));
    let classification="insufficient_evidence";
    let reason="Nearby geometry alone cannot identify a traversed OSM way or its physical continuity.";
    if (r.restricted>=.50) {
      classification="restricted_way_review";
      reason="A sufficiently aligned nearby OSM way carries an access limit. No alternative segment or matching way identity is proven.";
    } else if (lasting.length && p.distanceMeters<35) {
      classification="entrance_connection_gap";
      reason="External terminal touches this short diagnostic span; shared entrance topology is unconfirmed.";
    } else if (r.nearGradeFeature>=.50) {
      classification="grade_separation_review";
      reason="Nearby bridge/tunnel/layer tags require vertical alignment evidence.";
    } else if (r.centerline>=.55) {
      classification="road_centerline_representation";
      reason="Most probes align with a recorded carriageway while the actual pedestrian facility is unconfirmed.";
    } else if (r.excludedOrMissing>=.55) {
      classification="existing_graph_filter_or_unmapped_review";
      reason="Nearby pedestrian-type ways are absent from the admitted graph; exact way identity and admission remain unconfirmed.";
    } else if (r.parallelSidewalk>=.40) {
      classification="parallel_sidewalk_review";
      reason="A separate OSM sidewalk is near and parallel; proximity does not establish that the provider traversed it.";
    } else if (r.nearCrossing>=.35) {
      classification="crossing_alignment_review";
      reason="A mapped crossing is near the route geometry; its connector and direction are unconfirmed.";
    } else if (lasting.length) {
      classification="entrance_connection_gap";
      reason="This long diagnostic span contains an unverified destination snap, without proving any gap length or facility identity.";
    }
    return {segmentId:gap.id,odId:p.odId,provider:p.provider,profile:p.profile,routeId:p.routeId,
      geometry:gap.geometry,nearbyOsmWays:matched.nearby,phase7NearbyOsmWayIds:p.nearbyOsmWayIds??[],
      classification,evidence:{probeRatios:r,terminalPlaces:[...new Set(lasting.map(s=>s.placeId))],
        externalDistanceMeters:p.distanceMeters,wayIdentityVerified:false,geometryReplicatedFrom:"phase7/missing_network_segments.geojson"},
      verificationStatus:"investigation_only",admissionDecision:"withhold",reason};
  });
  const grid=({geometry})=>new Set(samples(geometry.coordinates).map(({point:[x,y]})=>
    Math.floor(x*88000/12)+":"+Math.floor(y*111195/12)));
  const grids=reviewed.map(grid);
  return reviewed.map((row,index)=>{
    const tiles=grids[index];
    const related=reviewed.filter((other,i)=>i!==index&&other.odId!==row.odId&&
      [...tiles].filter(tile=>grids[i].has(tile)).length>=Math.max(1,Math.min(tiles.size,grids[i].size)*.55));
    const relatedOds=[...new Set(related.map(other=>other.odId))].sort();
    const priority=row.evidence.terminalPlaces.length?"P1":relatedOds.length||
      ["restricted_way_review","grade_separation_review"].includes(row.classification)?"P2":"P3";
    return {...row,priority,repeatedAcrossOtherOdIds:relatedOds};
  });
}

function makeGapPoints(sites) {
  const result=[];
  for (const [key,site] of Object.entries(sites)) {
    const entrance=site.entrances[0], connection=site.connections[0];
    if (connection.connectionStatus==="verified_osm_topology") continue;
    if (entrance.entrancePoint) result.push(feature(key+":entrance",point(entrance.entrancePoint),
      {placeId:site.place.placeId,pointRole:"mapped_entrance",connectionStatus:connection.connectionStatus}));
    else result.push(feature(key+":representative",point(site.place.representativePoint),
      {placeId:site.place.placeId,pointRole:"representative_point_not_mapped_entrance",connectionStatus:connection.connectionStatus}));
    for (const [index,snap] of site.providerSnaps.entries()) {
      if (snap.providerSnappedPoint) result.push(feature(key+":snap:"+index,point(snap.providerSnappedPoint),
        {placeId:site.place.placeId,pointRole:"external_snap",...snap,routingEligibleAsConnection:false}));
    }
    for (const [index,reference] of site.nearbyReferencePoints.entries()) result.push(feature(key+":reference:"+index,
      point(reference.position),{placeId:site.place.placeId,...reference}));
  }
  return result;
}

function evidenceNearPlaces(sites,osm,graphEdges,dataVersion) {
  const records={};
  for (const [key,site] of Object.entries(sites)) {
    const center=site.place.representativePoint;
    const features=graphEdges.filter(f=>f.geometry.coordinates.some(c=>meters(c,center)<=120));
    const ids=new Set(features.map(f=>String(f.properties.osm_way_id)));
    const knownNodes=[...osm.nodes.values()].filter(n=>n.tags&&meters(position(n),center)<=120);
    const observations=[];
    for (const id of ids) {
      const way=osm.ways.get(id);
      if (!way) continue;
      const source=provenance("way",id,way,osm.waySources.get(id),dataVersion);
      observations.push(...measurement(way,"way:"+id).map(obs=>({...source,...obs})));
    }
    for (const node of knownNodes) {
      const id=String(node.id), source=provenance("node",id,node,osm.nodeSources.get(id),dataVersion);
      observations.push(...measurement(node,"node:"+id).map(obs=>({...source,...obs,coordinate:position(node)})));
    }
    const counts={};
    for (const item of observations) counts[item.property]=(counts[item.property]??0)+1;
    records[key]={radiusMeters:120,position:center,admittedIncidentEdges:site.connections[0].connectionEvidence.admittedIncidentEdgeIds,
      physicalFacts:observations,propertyCounts:counts,connectionEvidence:site.connections[0].connectionEvidence,
      accessibilityAssessment:"unknown",uncertainty:"Observed OSM tags apply to the named feature only; missing tags and measured field conditions are unknown"};
  }
  return records;
}

function fieldChecklist(sites) {
  const e=sites.ewha,s=sites.sogang;
  const coord=p=>p?.join(", ")??"좌표 미확인";
  const summary=site=>site.providerSnaps.filter(snap=>snap.providerSnappedPoint).map(snap=>
    "| "+snap.odId+" | "+snap.profile+" | "+coord(snap.providerSnappedPoint)+" | "+snap.representativeToSnapMeters.toFixed(2)+"m |")
    .join("\n");
  const canopy=e.publicEvidenceRefs.find(item=>item.placeName===e.place.placeName&&
    item.property==="recorded_external_entrance_width");
  return "# 신촌 보행 접속 현장 확인표\n\n"
    +"관찰값과 측정값을 구분하고, 사진 촬영이 허용되는 위치에서만 번호·방향·장벽을 기록한다. 좌표는 WGS84 경도, 위도 순서다.\n\n"
    +"## 우선 1 · 이대역 1번 출구\n\n"
    +"- OSM 3404904818 "+coord(e.entrances[0].entrancePoint)+". 최신 OSM 부모 way 조회 결과 "
      +(e.connections[0].connectionEvidence.latestParentWayCount??"미조회")+".\n"
    +(canopy?"- 서울교통공사 외부 출입구 자료에는 "+canopy.value+"m로 기록됐다. 현장 통과 유효폭은 별도로 측정한다.\n":"")
    +"- [ ] 지상에서 1번 출구 표지와 지상 보도의 실제 접점 좌표, 진행 방향, 공유 OSM 노드·way 또는 별도 실측 형상을 기록한다. 번호가 다른 출구는 별도로 기록한다.\n"
    +"- [ ] 계단 개수, 경사로·승강기 유무와 운행 상태, 지하·지상 층, 통과 가능한 최소 폭(cm)을 기록한다. 출입구 표지와 보도까지 연결 경로 사진을 각각 찍는다.\n"
    +"- [ ] 횡단보도 양단 연석 높이(mm), 경사(%), 노면 상태, 난간과 장벽을 서로 다른 위치로 기록한다.\n\n"
    +"| OD | 유형 | 외부 스냅 WGS84 | 대표점 거리 |\n| --- | --- | --- | ---: |\n"+summary(e)+"\n\n"
    +"## 우선 1 · 서강대학교 정문\n\n"
    +"- 지도 참고점 "+coord(s.place.representativePoint)+". 대학 공식 안내도의 정문과 기존 OSM 진단점 9958202193을 별도로 둔다. 정확한 보행자 문 좌표는 미확인이다.\n"
    +"- [ ] 정문 차량 개구부와 보행자 개구부를 분리해 위치, 출입 방향, 개방·통제 시간과 시간대, 표지 사진을 기록한다.\n"
    +"- [ ] 좁은 지점의 유효 통과 폭(cm), 단차(mm), 계단 개수, 경사(%), 경사로 및 노면을 각 위치별로 측정한다.\n"
    +"- [ ] 캠퍼스 밖 보도, 정문 통과점, 캠퍼스 안 보행로를 잇는 실제 동선을 하나의 현장 기록으로 대조한다. 관련 횡단보도와 정문 번호를 확인한다.\n\n"
    +"| OD | 유형 | 외부 스냅 WGS84 | 대표점 거리 |\n| --- | --- | --- | ---: |\n"+summary(s)+"\n\n"
    +"## 우선 2 · 그 밖의 후보\n\n"
    +"- [ ] `missing_segment_review.csv`에서 동일 출입구에 영향을 주거나 여러 OD에 반복되는 구간을 우선 확인한다.\n"
    +"- [ ] 보도·차도 중심선·평행 보도·입체교차를 구분한다. 하나의 점에서 보행로가 실제로 이어지는지와 이동 방향별 제한을 기록한다.\n"
    +"- [ ] 조사일·시간대·자료 출처·좌표 정확도·측정 도구를 남긴다. 기록 없는 필드는 미확인으로 둔다.\n";
}

function main() {
  mkdirSync(out,{recursive:true});
  const snapshot=read("sinchon_osm_expanded.json"), dataVersion=snapshot.osm3s.timestamp_osm_base;
  const body=read("phase7/ae_route_results.json");
  const graphNodes=new Map(read("phase5_5/pedestrian_nodes.geojson").features.map(f=>[String(f.id),f.geometry.coordinates]));
  const edges=read("phase5_5/pedestrian_edges.geojson").features;
  const osm=osmSources(snapshot);
  const publicObservations=optional("phase8/public_accessibility_data.json")?.observations??[];
  const {result:sites,verified,derived,stationGroup}=landmarks(body.cases,graphNodes,edges,osm,dataVersion,publicObservations);
  const review=reviewGaps(read("phase7/missing_network_segments.geojson").features,osm,edges,sites);
  const classes={},priorities={};
  for (const {classification,priority} of review) {
    classes[classification]=(classes[classification]??0)+1;
    priorities[priority]=(priorities[priority]??0)+1;
  }
  const locality=evidenceNearPlaces(sites,osm,edges,dataVersion);
  const osmRecords=osm.available.map(({name,url,collectedAt,httpStatus,file,sha256,stats})=>
    ({name,url,collectedAt,httpStatus,file,sha256,stats,license:osmLicense}));
  const summary={landmarks:Object.keys(sites).length,existingOsmConnections:verified.length,newGraphConnections:0,
    fieldVerified:0,reviewedExternalSpans:review.length,classificationCounts:classes,priorityCounts:priorities,
    publicFacilityObservations:publicObservations.length,
    sourceCoverage:{officialReadOnlyOsmResponses:osmRecords.length,latestEwhaParentWayUrl:officialEwha,
      latestEwhaParentWays:sites.ewha.connections[0].connectionEvidence.latestParentWayCount},
    osmSnapshotComparison:osm.differences};
  write("entrance_candidates.geojson",layer(derived));
  writeText("entrance_evidence.csv",csv(Object.values(sites).flatMap(site=>site.entrances.map((entrance,i)=>{
    const connection=site.connections[i];
    return {...site.place,...entrance,source:entrance.source.sourceUrl,connectedGraphNodeId:connection.connectedGraphNodeId,
      connectionStatus:connection.connectionStatus,sourceId:entrance.source.sourceId,sourceType:entrance.source.sourceType,
      license:entrance.source.license,observedAt:entrance.source.observedAt,collectedAt:entrance.source.collectedAt,
      lastUpdatedAt:entrance.source.lastUpdatedAt,evidenceLevel:entrance.source.evidenceLevel,
      verificationMethod:entrance.source.verificationMethod,connectionEvidence:connection.connectionEvidence};
  }))));
  write("last_meter_validation.json",{schemaVersion:1,dataVersion,...wgs84,landmarks:sites,
    stationEntranceGroups:stationGroup?[stationGroup]:[],summary,osmSources:osmRecords});
  write("last_meter_gaps.geojson",layer(makeGapPoints(sites)));
  write("validated_connections.geojson",layer(verified));
  writeText("missing_segment_review.csv",csv(review));
  write("accessibility_evidence.json",{schemaVersion:1,dataVersion,...wgs84,landmarks:locality,
    publicFacilityObservations:publicObservations,
    treatment:"A facility record describes its own scope. It does not verify an outdoor path or a separate entrance.",
    fieldMeasurements:0,osmSources:osmRecords});
  writeText("field_verification_checklist.md",fieldChecklist(sites));
  console.log(JSON.stringify(summary));
}

main();
