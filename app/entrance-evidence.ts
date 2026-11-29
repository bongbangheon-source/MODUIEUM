import { externalDistance } from "./external-validation.ts";
import type { EvidenceSource } from "./accessibility-evidence.ts";
import type { Position } from "./network.ts";

export type ConnectionStatus = "verified_osm_topology" | "authoritative_mapped_connection" |
  "field_verified_connection" | "candidate_connection" | "disconnected" | "unknown";
export type PlaceEvidence = {
  placeId:string; placeName:string; placeCategory:string; representativePoint:Position|null;
  source:EvidenceSource; sourceTimestamp?:string|null;
};
export type EntranceEvidence = {
  entranceId:string; placeId:string; entrancePoint:Position; entranceType:string;
  pedestrianAccess:"open"|"restricted"|"unknown"; wheelchairAccessibility:"documented_yes"|"documented_no"|"unknown";
  width?:number|null; documentedOuterWidth?:{meters:number;source:EvidenceSource}; ramp?:boolean|null; level?:string|null; openingHours?:string|null; source:EvidenceSource;
};
export type ConnectorEvidence = {
  entranceId:string; connectedGraphNodeId:string; graphPoint:Position; graphLevel?:string|null;
  connectorGeometry?:Position[]|null; connectorDistance?:number|null;
  connectionEvidence:EvidenceSource; connectionStatus:ConnectionStatus;
  accessibilityStatus?:EntranceEvidence["wheelchairAccessibility"];
};

const days=["Mo","Tu","We","Th","Fr","Sa","Su"];
const weekdayInSeoul=new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Seoul",weekday:"short"});
const timeInSeoul=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Seoul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

export function entranceOpening(hours:string|null|undefined,at:Date):"open"|"closed"|"unknown" {
  const rule=hours?.trim();
  if(rule==="24/7")return "open";
  if(rule==="off"||rule==="closed")return "closed";
  if(!rule||!Number.isFinite(at.getTime()))return "unknown";
  // Support simple OSM daily/weekday rules. Holidays and complex rules remain unknown.
  const m=/^(?:(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))? )?([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/.exec(rule);
  if(!m||(m[5]==="24"&&m[6]!=="00"))return "unknown";
  const start=Number(m[3])*60+Number(m[4]),end=Number(m[5])*60+Number(m[6]);
  if(end===start)return "unknown";
  const day=days.indexOf(weekdayInSeoul.format(at).slice(0,2));
  const [h,n]=timeInSeoul.format(at).split(":").map(Number);
  const first=m[1]?days.indexOf(m[1]):0,last=m[2]?days.indexOf(m[2]):m[1]?first:6;
  const active=(d:number)=>first<=last?d>=first&&d<=last:d>=first||d<=last;
  const minute=h*60+n;
  return (end>start?active(day)&&minute>=start&&minute<end:
    active(day)&&minute>=start||active((day+6)%7)&&minute<end)?"open":"closed";
}

const splitLevels=(s:string)=>s.split(";").map(x=>x.trim());
const separate=(a?:string|null,b?:string|null)=>
  !!a&&!!b&&!splitLevels(a).some(level=>splitLevels(b).includes(level));
const close=(a:Position,b:Position)=>externalDistance(a,b)<=.25;
function meaningfulSource(source:EvidenceSource) {
  return !!source.sourceId&&!!source.verificationMethod;
}
function connectorProof(entrance:EntranceEvidence,connector:ConnectorEvidence) {
  const evidence=connector.connectionEvidence;
  if(!meaningfulSource(evidence)||!connector.connectedGraphNodeId)return false;
  if(connector.connectionStatus==="verified_osm_topology")
    return evidence.sourceType==="osm"&&connector.connectedGraphNodeId===entrance.entranceId&&
      close(entrance.entrancePoint,connector.graphPoint);
  const shape=connector.connectorGeometry;
  if(!shape||shape.length<2)return false;
  const aligned=close(shape[0],entrance.entrancePoint)&&close(shape.at(-1)!,connector.graphPoint);
  if(!aligned)return false;
  return (connector.connectionStatus==="authoritative_mapped_connection"&&evidence.sourceType==="official")||
    (connector.connectionStatus==="field_verified_connection"&&evidence.sourceType==="field"&&!!evidence.observedAt);
}
export function assessLastMeter(place:PlaceEvidence,entrance?:EntranceEvidence,connector?:ConnectorEvidence,
  snapped?:Position|null,at=new Date(),wheelchair=false) {
  let status:ConnectionStatus="unknown";
  let reason="entrance_location_unknown";
  const matched=entrance?.placeId===place.placeId?entrance:undefined;
  const mapped=connector?.entranceId===matched?.entranceId?connector:undefined;
  const operating=entranceOpening(matched?.openingHours,at);
  if(matched) {
    status="candidate_connection";
    reason="admitted_connector_unconfirmed";
    if(matched.pedestrianAccess==="restricted"||operating==="closed"||
        (wheelchair&&matched.wheelchairAccessibility==="documented_no")){
      status="disconnected";
      reason="explicit_entrance_constraint";
    }else if(mapped&&(mapped.connectionStatus==="disconnected"||separate(matched.level,mapped.graphLevel))){
      status="disconnected";
      reason="level_or_topology_conflict";
    }else if(mapped&&connectorProof(matched,mapped)){
      if(snapped&&!close(snapped,mapped.graphPoint))reason="provider_snap_not_at_documented_connection";
      else {status=mapped.connectionStatus;reason="documented_connector";}
    }
  }
  return {status,reason,operating,representativePoint:place.representativePoint,entrancePoint:matched?.entrancePoint??null,
    providerSnappedPoint:snapped??null,connectedGraphNodeId:mapped?.connectedGraphNodeId||null,
    connectorGeometry:mapped?.connectorGeometry??null,connectorDistance:mapped?.connectorDistance??null,
    entranceToSnapMeters:matched&&snapped?externalDistance(matched.entrancePoint,snapped):null,
    accessibilityStatus:matched?.wheelchairAccessibility??"unknown",
    documentedOuterWidth:matched?.documentedOuterWidth??null,evidence:mapped?.connectionEvidence??matched?.source??null};
}

export const documentedConnection=(status:ConnectionStatus)=>
  status==="verified_osm_topology"||status==="authoritative_mapped_connection"||status==="field_verified_connection";

export function rankEntrances(place:PlaceEvidence,entrances:EntranceEvidence[],connectors:ConnectorEvidence[],at:Date,wheelchair=false) {
  return entrances.filter(e=>e.placeId===place.placeId).map(entrance=>({
    entrance,result:assessLastMeter(place,entrance,connectors.find(c=>c.entranceId===entrance.entranceId),null,at,wheelchair),
  })).filter(x=>x.result.status!=="disconnected").sort((a,b)=>
    Number(documentedConnection(b.result.status))-Number(documentedConnection(a.result.status))||
    (wheelchair?Number(b.entrance.wheelchairAccessibility==="documented_yes")-
      Number(a.entrance.wheelchairAccessibility==="documented_yes"):0)||
    Number(b.result.operating==="open")-Number(a.result.operating==="open")||
    a.entrance.entranceId.localeCompare(b.entrance.entranceId));
}
