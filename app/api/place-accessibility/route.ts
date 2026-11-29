import { searchAccessibilityCloud } from "../../accessibility-cloud";
import { combineFacilityReports, reportedAccessibility, seoulFacilities } from "../../phase9-accessibility-data";
import type { PlaceAccessibilityReply } from "../../place-accessibility-types";
import { comparePlaces, type PlaceReference } from "../../phase9-place-matching";
import { cachedFacilityDetail, facilityDetailSource } from "../../public-data-portal";

export const runtime="nodejs";
const headers={"Cache-Control":"no-store"};
const reply=(body:PlaceAccessibilityReply|{error:string},status=200)=>Response.json(body,{status,headers});
const httpsLink=(v:string|null|undefined)=>{try{const url=new URL(v??"");return url.protocol==="https:"?url.href:undefined;}catch{return undefined;}};
const safe=(v:unknown)=>typeof v==="string"?v.trim().slice(0,240):undefined;

function reference(body:unknown):PlaceReference|null {
  if(!body||typeof body!=="object"||Array.isArray(body))return null;
  const data=body as Record<string,unknown>;
  const id=safe(data.id),name=safe(data.name);
  const p=data.position;
  if(!id||!name||!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||
    p[0]<126.9167236||p[0]>126.9599085||p[1]<37.5454901||p[1]>37.5883603)return null;
  const source=id.startsWith("oa23030:")?"seoul_csv":id.startsWith("kakao:")?"kakao":"local";
  const explicitEntrance=data.positionRole==="entrance";
  const osm=/^osm:node:(\d+)$/.exec(id);
  return {id,name,source,address:safe(data.address),category:safe(data.category),position:[p[0],p[1]],
    positionRole:explicitEntrance?"entrance":"representative",
    identifiers:osm?[{namespace:"osm:node",value:osm[1]}]:[]};
}

export async function POST(request:Request) {
  if(request.headers.get("sec-fetch-site")==="cross-site")return reply({error:"잘못된 요청입니다."},403);
  let target;
  try{
    const text=await request.text();
    target=text.length<=4096?reference(JSON.parse(text)):null;
  }catch{target=null;}
  if(!target||!target.position)return reply({error:"신촌 조사 범위에 있는 장소를 선택해 주세요."},400);
  const [csv,cloud]=await Promise.all([seoulFacilities(),searchAccessibilityCloud({
    center:target.position,radiusMeters:150,limit:12,
  })]);
  const states={confirmed:0,candidate:0,conflicting:0};
  const records:PlaceAccessibilityReply["records"]=[];
  let facilityId:string|undefined;
  for(const source of csv){
    const match=comparePlaces(source,target);
    if(match.status==="unmatched")continue;
    states[match.status]++;
    if(match.status==="confirmed"){
      if (!source.facilityIdConflict && source.id===target.id && target.positionRole==="representative")
        facilityId=source.identifiers?.find(id=>id.namespace==="seoul-oa23030-facility-id")?.value;
      records.push({
      source:"서울시 시설 목록",license:source.license,sourceUrl:source.sourceUrl,updatedAt:source.dataUpdatedAt,
      assessment:"unknown",note:"시설 등록 정보입니다. 포털 갱신일이며 출입구·유효 폭·승강기 운행 정보는 미기록입니다.",
      });
    }
  }
  const detail=facilityId?await cachedFacilityDetail(facilityId):null;
  if (detail?.value.length) records.unshift({source:"한국사회보장정보원 편의시설 상세 API",
    sourceUrl:facilityDetailSource,updatedAt:null,collectedAt:detail.collectedAt,assessment:"unknown",
    note:"시설 대장의 편의시설 기록입니다. 현재 가동과 출입구까지의 보행 연결은 별도 확인이 필요합니다.",features:detail.value});
  let cloudConflict=false;
  for(const place of cloud.places){
    if(!place.publicDisplayAllowed)continue;
    const osm=/^osm:(node|way|relation):(\d+)$/.exec(place.originalId??"");
    const match=comparePlaces({id:place.id,source:"accessibility.cloud",name:place.name,
      address:place.address,category:place.category,position:place.position?[...place.position]:null,positionRole:"representative",
      identifiers:osm?[{namespace:"osm:"+osm[1],value:osm[2]}]:[]},target);
    if(match.status==="unmatched")continue;
    states[match.status]++;
    if(match.status==="confirmed"&&place.wheelchairConflict)cloudConflict=true;
    if(match.status==="confirmed")records.push({
      source:place.sourceName??"accessibility.cloud",license:place.licenseName??undefined,
      sourceUrl:httpsLink(place.licenseUrl),updatedAt:place.sourceUpdatedAt,
      assessment:reportedAccessibility(place.wheelchair),
      note:"장소 접근성 기록입니다. 구간과 출입구의 현장 통행은 별도 확인이 필요합니다.",
    });
  }
  const merged=combineFacilityReports(records.map(item=>item.assessment));
  const conflict=cloudConflict||merged.conflict||states.conflicting>0;
  return reply({assessment:conflict?"unknown":merged.assessment,conflict,
    evidenceStatus:conflict?"conflicting":records.some(r=>r.assessment!=="unknown")?
      "community_report":states.confirmed?"authoritative_record":states.candidate?"candidate":"unknown",
    cloudStatus:cloud.status,confirmedCount:states.confirmed,candidateCount:states.candidate,
    conflictingCount:states.conflicting,facilityDetailStatus:facilityId?(detail?(detail.value.length?"api":"empty"):"unavailable"):undefined,
    records:records.slice(0,6)});
}
