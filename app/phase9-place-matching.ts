import type { Position } from "./network";

export type PlaceIdentifier = {namespace:string; value:string};
export type PlaceReference = {
  source:string; id:string; name?:string|null; aliases?:readonly string[];
  address?:string|null; category?:string|null; position?:Position|null;
  positionRole?:"representative"|"entrance"; identifiers?:readonly PlaceIdentifier[];
  entranceNumber?:string|null; level?:string|null;
};
type MatchStatus = "confirmed"|"candidate"|"unmatched"|"conflicting";
const statuses:Record<Exclude<MatchStatus,"unmatched">,number> = {confirmed:0,conflicting:1,candidate:2};
const candidateMeters = 60;
const probableSameIdMaxMeters = 250;

function normalized(text:string|null|undefined) {
  return text?.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")??"";
}
const categoryAliases = new Map([
  ["대학교","university"],["대학","university"],["university","university"],
  ["지하철역","station"],["철도역","station"],["subwaystation","station"],["railstation","station"],
  ["카페","cafe"],["coffee","cafe"],["cafe","cafe"],["식당","restaurant"],["음식점","restaurant"],["restaurant","restaurant"],
  ["복지관","communitycentre"],["communitycenter","communitycentre"],["communitycentre","communitycentre"],
  ["hospital","hospital"],["병원","hospital"],["hotel","hotel"],["숙박시설","hotel"],
]);
const category = (text:string|null|undefined) => categoryAliases.get(normalized(text))??null;
const address = (text:string|null|undefined) => normalized(text).replace(/^서울특별시/,"서울");
function valid(point:Position|null|undefined):point is Position {
  return Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&
    Math.abs(point[0])<=180&&Math.abs(point[1])<=90;
}

function distance(a:PlaceReference["position"],b:PlaceReference["position"]) {
  if (!valid(a)||!valid(b)) return null;
  const r = Math.PI/180;
  const h = Math.sin((a[1]-b[1])*r/2)**2+
    Math.cos(a[1]*r)*Math.cos(b[1]*r)*Math.sin((a[0]-b[0])*r/2)**2;
  return 12_742_017.6*Math.asin(Math.sqrt(Math.min(1,h)));
}

function identifiers(ref:PlaceReference) {
  return [ {namespace:"source:"+ref.source.toLowerCase().trim(),value:ref.id},...(ref.identifiers??[]) ]
    .filter(id=>id.namespace.trim()&&id.value.trim())
    .map(id=>({namespace:id.namespace.trim().toLowerCase(),value:id.value.trim()}));
}

function different(a:string|null|undefined,b:string|null|undefined) {
  return !!a?.trim()&&!!b?.trim()&&a.trim()!==b.trim();
}

export function comparePlaces(record:PlaceReference,target:PlaceReference) {
  const names = new Set([record.name,...record.aliases??[]].map(normalized).filter(Boolean));
  const idA = identifiers(record),idB = identifiers(target);
  const shared = idA.filter(a=>idB.some(b=>a.namespace===b.namespace&&a.value===b.value));
  const distanceMeters = distance(record.position,target.position);
  const addressA = address(record.address),addressB = address(target.address);
  const leftType = category(record.category),rightType = category(target.category);
  const signals = {
    name:[target.name,...target.aliases??[]].map(normalized).some(name=>names.has(name)),
    address:!!addressA&&addressA===addressB,category:!!leftType&&leftType===rightType,
    near:distanceMeters!==null&&distanceMeters<=candidateMeters,
  };
  const sameId = shared.length>0;
  const plausibleIdentity = signals.name&&(signals.address||signals.near);
  const conflicts:string[] = [];
  if (sameId||plausibleIdentity) {
    if (different(record.positionRole,target.positionRole)) conflicts.push("position_roles_differ");
    const bothEntrances = record.positionRole==="entrance"&&target.positionRole==="entrance";
    if (bothEntrances&&different(record.entranceNumber,target.entranceNumber)) conflicts.push("entrance_numbers_differ");
    if (bothEntrances&&different(record.level,target.level)) conflicts.push("entrance_levels_differ");
    if (leftType&&rightType&&leftType!==rightType) conflicts.push("categories_differ");
    if (distanceMeters!==null&&distanceMeters>probableSameIdMaxMeters) conflicts.push("coordinates_disagree");
    const commonNamespaces = new Set(idA.filter(a=>!a.namespace.startsWith("source:")&&
      idB.some(b=>a.namespace===b.namespace)).map(id=>id.namespace));
    if ([...commonNamespaces].some(namespace=>!shared.some(id=>id.namespace===namespace)))
      conflicts.push("qualified_identifiers_disagree");
  }
  const corroborated = signals.name&&(signals.address||(signals.near&&signals.category));
  const status:MatchStatus = conflicts.length?"conflicting":sameId?"confirmed":corroborated?"candidate":"unmatched";
  return {status,distanceMeters,signals,sharedIdentifiers:shared,conflicts,
    reason:status==="confirmed"?"shared_qualified_identifier":status==="conflicting"?"identity_evidence_conflicts":
      status==="candidate"?"name_with_independent_corroboration":"insufficient_identity_evidence"};
}

export function matchPlace(record:PlaceReference,targets:readonly PlaceReference[]) {
  const matches = targets.map(target=>({target,...comparePlaces(record,target)}))
    .filter(row=>row.status!=="unmatched")
    .sort((a,b)=>(statuses[a.status as keyof typeof statuses]-statuses[b.status as keyof typeof statuses])||
      (a.distanceMeters??Infinity)-(b.distanceMeters??Infinity)||a.target.id.localeCompare(b.target.id));
  const confirmed = matches.filter(row=>row.status==="confirmed");
  const contradictoryIdentity = matches.some(row=>row.status==="conflicting"&&row.sharedIdentifiers.length>0);
  if (confirmed.length>1||contradictoryIdentity) return {status:"conflicting" as const,target:null,matches};
  const first = matches[0];
  return {status:first?.status??"unmatched",target:first?.status==="confirmed"?first.target:null,matches};
}
