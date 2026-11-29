import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PlaceReference } from "./phase9-place-matching";
import { placeTerm, type Place } from "./places";

export type EvidenceStatus="field_verified"|"authoritative_record"|"osm_record"|"community_report"|
  "candidate"|"unknown"|"conflicting";
export type AccessibilityAssessment="accessible"|"partially_accessible"|"inaccessible"|"unknown";
export type FacilityRecord=PlaceReference&{
  originalId:string;sourceId:string;sourceUrl:string;datasetName:string;license:string;
  collectedAt:string;observedAt:string|null;dataUpdatedAt:string|null;
  entranceId:string|null;evidenceStatus:EvidenceStatus;accessibilityAssessment:AccessibilityAssessment;
  attributes:Record<string,unknown>;facilityIdConflict:boolean;
};

let records:Promise<FacilityRecord[]>|undefined;
export function seoulFacilities() {
  if(!records){
    const path=join(process.cwd(),"data","phase1","sinchon-expansion","phase9","phase9_accessibility_evidence.json");
    records=readFile(path,"utf8").then(raw=>(JSON.parse(raw) as {records:FacilityRecord[]}).records).catch(()=>{
      records=undefined;
      return [];
    });
  }
  return records;
}

export async function searchSeoulFacilities(query:string):Promise<Place[]> {
  const term=placeTerm(query);
  if(term.length<2)return [];
  const ranked=(await seoulFacilities()).filter(record=>record.position&&record.name&&
    (placeTerm(record.name).includes(term)||placeTerm(record.address??"").includes(term)));
  return ranked.sort((a,b)=>Number(placeTerm(b.name??"")===term)-Number(placeTerm(a.name??"")===term))
    .slice(0,6).map(p=>({id:p.id,name:p.name!,position:p.position!,source:"서울시 시설 목록",
      category:p.category??undefined,address:p.address??undefined,dataUpdatedAt:p.dataUpdatedAt??undefined}));
}

export function reportedAccessibility(value:unknown):AccessibilityAssessment {
  if(value===true||value==="yes"||value==="accessible")return "accessible";
  if(value===false||value==="no"||value==="inaccessible")return "inaccessible";
  if(value==="limited"||value==="partially_accessible")return "partially_accessible";
  return "unknown";
}
export function combineFacilityReports(observations:AccessibilityAssessment[]) {
  const stated=[...new Set(observations.filter(value=>value!=="unknown"))];
  return {assessment:stated.length===1?stated[0]:"unknown" as AccessibilityAssessment,
    conflict:stated.length>1};
}
