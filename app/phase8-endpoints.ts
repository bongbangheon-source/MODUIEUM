import { externalDistance } from "./external-validation.ts";
import { assessLastMeter, documentedConnection, entranceOpening, rankEntrances, type ConnectorEvidence, type EntranceEvidence,
  type PlaceEvidence } from "./entrance-evidence.ts";
import { daewooMainBuilding, phase8Facilities } from "./phase8-facilities.ts";
import { phase7Landmarks } from "./phase7-landmarks.ts";
import type { EvidenceSource } from "./accessibility-evidence";
import type { RouteEndpoint } from "./external-route-types";
import type { Point, Position } from "./network";

const snapshot="2026-11-29T13:30:21Z";
const sourceFor=(id:string):EvidenceSource=>({sourceId:"osm:node:"+id,sourceType:"osm",
  sourceUrl:"https://www.openstreetmap.org/node/"+id,collectedAt:snapshot,
  evidenceLevel:"documented",verificationMethod:"osm_node_and_admitted_incident_way"});
const metroCanopyWidths:Record<string,number>={"3404904818":2.47,"3404915395":4.10};
const outerWidth=(id:string)=>metroCanopyWidths[id]?{
  meters:metroCanopyWidths[id],source:{sourceId:"seoul-metro-canopy:15082999:"+id,sourceType:"official" as const,
    sourceUrl:"https://www.data.go.kr/data/15082999/fileData.do",evidenceLevel:"documented" as const,
    verificationMethod:"station_line_and_exit_number_match"},
}:undefined;
const restriction=new Set(["no","private","customers","destination","delivery","permit","use_sidepath"]);
const explicitEntrance=(node:Point,official:Set<string>)=>official.has(node.id)||
  node.tags?.railway==="subway_entrance"||!!node.tags?.entrance&&node.tags.entrance!=="no";

export const isDaewooMainBuilding=(endpoint:RouteEndpoint)=>endpoint.placeId===daewooMainBuilding.id&&
  !endpoint.entranceId&&externalDistance(endpoint.position,daewooMainBuilding.position)<=2;

function recordEntrance(placeId:string,node:Point):EntranceEvidence {
  const t=node.tags??{};
  const restricted=restriction.has(t.foot??t.access??"")||t.locked==="yes"||
    Boolean(t["foot:conditional"]||t["access:conditional"]);
  return {entranceId:node.id,placeId,entrancePoint:node.position,entranceType:t.railway??t.entrance??"mapped_gate",
    pedestrianAccess:restricted?"restricted":["yes","designated","official"].includes(t.foot??t.access??"")?"open":"unknown",
    wheelchairAccessibility:t.wheelchair==="yes"?"documented_yes":t.wheelchair==="no"?"documented_no":"unknown",
    source:sourceFor(node.id),documentedOuterWidth:outerWidth(node.id),level:t.level??null,openingHours:t.opening_hours??null};
}

/** Node IDs must be from the admitted snapshot or an explicitly sourced entrance observation. */
export function phase8Endpoint(endpoint:RouteEndpoint,byNode:ReadonlyMap<string,Point>,official:Set<string>,
  at:Date,wheelchair:boolean) {
  const landmark=phase7Landmarks.find(place=>place.id===endpoint.placeId&&externalDistance(place.position,endpoint.position)<=2);
  const facility=isDaewooMainBuilding(endpoint)?daewooMainBuilding:phase8Facilities.find(item=>item.id===endpoint.placeId&&
    item.entrances.some(e=>externalDistance(e.position,endpoint.position)<=2));
  const requestedId=landmark?.entranceId??endpoint.entranceId;
  const direct=requestedId?byNode.get(requestedId):undefined;
  const exact=direct&&externalDistance(direct.position,endpoint.position)<=2?direct:undefined;
  const identityMismatch=Boolean(
    (landmark?.entranceId&&endpoint.entranceId&&landmark.entranceId!==endpoint.entranceId)||
    (facility&&endpoint.entranceId&&!facility.entrances.some(e=>e.id===endpoint.entranceId&&
      externalDistance(e.position,endpoint.position)<=2))||(direct&&!exact));
  const east=landmark?.id==="phase7:ewha";
  const place:PlaceEvidence={placeId:landmark?.id??facility?.id??requestedId??"requested_point",
    placeName:landmark?.name??facility?.name??exact?.name??"선택 지점",
    placeCategory:east||landmark?.id==="phase7:sinchon"?"station":"place",
    representativePoint:landmark?.entranceId||east||facility?null:endpoint.position,
    source:exact?sourceFor(exact.id):east?sourceFor("3404904818"):{sourceId:landmark?.id??"requested_point",
      sourceType:"provider",evidenceLevel:"reported",verificationMethod:"representative_location"},
    sourceTimestamp:exact?snapshot:null};
  const entries=facility?facility.entrances.flatMap(item=>{
    const node=byNode.get(item.id);
    if(!node||externalDistance(item.position,node.position)>.25||
      (facility.level&&node.tags?.level&&!node.tags.level.split(";").map(level=>level.trim()).includes(facility.level)))return [];
    return [{...recordEntrance(place.placeId,node),level:node.tags?.level??facility.level}];
  }):exact&&explicitEntrance(exact,official)?[recordEntrance(place.placeId,exact)]:[];
  const connectors:ConnectorEvidence[]=entries.map(e=>({entranceId:e.entranceId,connectedGraphNodeId:e.entranceId,
    graphPoint:e.entrancePoint,graphLevel:e.level,connectorDistance:0,connectorGeometry:null,
    connectionStatus:"verified_osm_topology",connectionEvidence:e.source,accessibilityStatus:e.wheelchairAccessibility}));
  if(east&&landmark){
    // Current direct OSM node/ways evidence returned no incident way for this named exit.
    const source=sourceFor("3404904818");
    entries.push({entranceId:"3404904818",placeId:place.placeId,entrancePoint:landmark.position,entranceType:"subway_entrance",
      pedestrianAccess:"unknown",wheelchairAccessibility:"unknown",documentedOuterWidth:outerWidth("3404904818"),source});
    connectors.push({entranceId:"3404904818",connectedGraphNodeId:"",graphPoint:landmark.position,
      connectionStatus:"disconnected",connectionEvidence:{...source,verificationMethod:"official_osm_node_ways_returned_empty"}});
  }
  const ranked=rankEntrances(place,entries,connectors,at,wheelchair);
  const directRecord=exact?recordEntrance(place.placeId,exact):undefined;
  const audited=entries.length?entries:directRecord?[directRecord]:[];
  const entranceAudit=audited.map(entrance=>{
    const operating=entranceOpening(entrance.openingHours,at);
    const codes=[
      ...(operating==="closed"?["REQUEST_RESTRICTION" as const]:[]),
      ...(entrance.pedestrianAccess==="restricted"||wheelchair&&entrance.wheelchairAccessibility==="documented_no"?
        ["VERIFIED_ACCESSIBILITY_BLOCK" as const]:[]),
      ...(operating==="unknown"?["ENTRANCE_STATUS_UNKNOWN" as const]:[]),
    ];
    return {entranceId:entrance.entranceId,facilityId:place.placeId,coordinates:entrance.entrancePoint,
      status:operating==="closed"?"REPORTED_CLOSED" as const:operating==="open"?"REPORTED_OPEN" as const:"UNKNOWN" as const,
      timezone:"Asia/Seoul",checkedAt:at.toISOString(),openingHours:entrance.openingHours??null,level:entrance.level??null,
      pedestrianAccess:entrance.pedestrianAccess,wheelchairAccessibility:entrance.wheelchairAccessibility,
      source:entrance.source,codes};
  });
  const block=entranceAudit.some(e=>e.codes.includes("REQUEST_RESTRICTION")||e.codes.includes("VERIFIED_ACCESSIBILITY_BLOCK"));
  const blocked=identityMismatch||!ranked.length&&block;
  const requestedEntry=entries.find(e=>e.entranceId===requestedId);
  const entry=ranked.find(e=>e.entrance.entranceId===requestedId)?.entrance??ranked[0]?.entrance??requestedEntry??entries[0];
  const alternate=(selected?:EntranceEvidence)=>Boolean(facility&&selected&&
    (requestedId?selected.entranceId!==requestedId:externalDistance(selected.entrancePoint,endpoint.position)>2));
  const summary=(snapped?:Position|null,selectedId?:string)=>{
    const selected=selectedId?entries.find(e=>e.entranceId===selectedId):entry;
    const connector=connectors.find(c=>c.entranceId===selected?.entranceId);
    const result=assessLastMeter(place,selected,connector,snapped,at,wheelchair);
    return {...result,entranceId:selected?.entranceId??null,alternativeEntrance:alternate(selected),
      ...(alternate(selected)&&documentedConnection(result.status)?
        {status:"candidate_connection" as const,reason:"same_facility_alternative_internal_connection_unknown"}:{})};
  };
  const routes=blocked?[]:ranked.length?ranked.flatMap(({entrance})=>byNode.get(entrance.entranceId)??[]):exact?[exact]:[];
  return {place,entries,connectors,nodes:routes,requestPoint:entry?.entrancePoint??endpoint.position,blocked,summary,
    trace:{requestedPosition:endpoint.position,requestedEntranceId:requestedId??null,
      identityMismatch,entranceAudit,mappedNodeIds:routes.map(node=>node.id),
      alternatives:ranked.filter(item=>alternate(item.entrance)).map(({entrance})=>({entranceId:entrance.entranceId,
        facilityId:entrance.placeId,point:entrance.entrancePoint,level:entrance.level??null,interiorConfirmed:false})),
      blocked}};
}
