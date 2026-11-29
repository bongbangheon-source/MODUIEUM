export type SupportPosition = [number, number];
export type SupportCenter = {
  id:string;name:string;address:string|null;position:number[]|null;
  total:number|null;slope:number|null;lift:number|null;vehicleTypes:string|null;
  phones:string[];website:string|null;app:string|null;advance:string|null;
  reservationWeekday:(string|null)[];reservationWeekend:(string|null)[];
  operationWeekday:(string|null)[];operationWeekend:(string|null)[];
  eligibility:string|null;restrictions:string|null;inside:string|null;outside:string|null;
  fare:string|null;agency:string|null;date:string|null;source?:string;
  scheduleNote?:string;
};
export type SupportMatch = {center:SupportCenter;area:"recorded"|"conditional"|"unknown";distanceKm:number|null};
export type SupportReply = {matches:SupportMatch[];source:string;collectedAt:string;mode:"api"|"snapshot"};

export const supportSource = "https://www.data.go.kr/data/15028207/standard.do";
export const supportOperator: SupportCenter = {
  id:"seoul-facilities-calltaxi",name:"서울시설공단 장애인콜택시",address:"서울특별시 성동구 청계천로 540",position:null,
  total:null,slope:null,lift:null,vehicleTypes:"휠체어 탑승 지원 차량",phones:["15884388"],website:"https://calltaxi.sisul.or.kr/",
  app:"장콜",advance:"즉시 접수와 조건부 전일·심야 접수. 상세 시간은 운영기관 안내 확인.",
  reservationWeekday:[],reservationWeekend:[],operationWeekday:["00:00","24:00"],operationWeekend:["00:00","24:00"],
  scheduleNote:"24시간 운행 안내. 접수 방법과 시간은 이용 유형·지역에 따라 다릅니다.",
  eligibility:"중증 보행장애인 등 운영기관 기준에 해당하는 등록 이용자. 일시적 장애는 별도 자격 및 서류 요건이 있습니다.",
  restrictions:"신규 이용자는 전화로 등록 절차를 확인하세요. 관외 이용에는 목적지·증빙 등 추가 조건이 적용될 수 있습니다.",
  inside:"서울특별시 전역",
  outside:"경기도·인천광역시 일부 이용은 서울 출발 및 목적지별 조건 적용. 광역이동 안내 확인.",
  fare:"기본 5km까지 1,500원. 이후 10km까지 km당 280원, 10km 초과분 km당 70원. 주차·통행료 별도.",
  agency:"서울시설공단",date:null,source:"https://www.sisul.or.kr/open_content/calltaxi/introduce/receipt.jsp",
};

const aliases: Record<string,string> = {
  서울:"서울특별시", 서울시:"서울특별시", 경기:"경기도", 인천:"인천광역시", 인천시:"인천광역시",
  부산:"부산광역시", 대전:"대전광역시", 대구:"대구광역시", 울산:"울산광역시",
  광주:"광주광역시", 세종:"세종특별자치시", 강원:"강원특별자치도", 제주:"제주특별자치도",
  충남:"충청남도", 충북:"충청북도", 전남:"전라남도", 전북:"전북특별자치도", 경북:"경상북도", 경남:"경상남도",
};
const local = /^(?:신촌(?:역|동)?|이대(?:역)?|연세대(?:학교)?|서강대(?:학교)?|홍대입구(?:역)?)(?:$|[\s에서로부터])/;
const seoul = "서울특별시";
const regionWords = (value:string) => {
  const names = value.match(/[가-힣]+/g) ?? [];
  return names.flatMap(name => {
    if (aliases[name]) return [aliases[name]];
    // Free-text coverage often concatenates an administrative name and 전역/관내.
    const area = /^(.+?(?:특별자치도|특별자치시|특별시|광역시|도|시|군|구))(?:(?:전지역|전역|관내|내))?$/.exec(name)?.[1];
    return area && area.length >= 2 ? [aliases[area] ?? area] : [];
  });
};
const seoulDistricts = new Set("종로구 중구 용산구 성동구 광진구 동대문구 중랑구 성북구 강북구 도봉구 노원구 은평구 서대문구 마포구 양천구 강서구 구로구 금천구 영등포구 동작구 관악구 서초구 강남구 송파구 강동구".split(" "));
export function supportRegion(text:string) {
  if (!text.trim()) return [];
  if (local.test(text.trim())) return [seoul];
  const words = regionWords(text);
  const addressWords = words.filter(word => word !== "특별자치시" && word !== "특별시");
  if (addressWords.length === 1 && ["서대문구","마포구"].includes(addressWords[0])) return [seoul,...addressWords];
  return addressWords;
}

export function supportPosition(value:unknown):SupportPosition|null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [lon,lat] = value;
  return typeof lon==="number" && typeof lat==="number" && lon>=124 && lon<=132 && lat>=32 && lat<=39 ? [lon,lat] : null;
}

export function supportAreaForPosition([lon,lat]:SupportPosition) {
  // Conservative fallback for the active Sinchon map area. An address or explicit region takes precedence.
  return lon>=126.92 && lon<=126.96 && lat>=37.54 && lat<=37.58 ? seoul : "";
}

function areaMatches(text:string|null, requested:string[], address:string|null, allowLocalReference=false){
  if (!text || !requested.length) return false;
  const regions = regionWords(text);
  const addressRegions = supportRegion(address ?? "");
  if (allowLocalReference && /^(?:관내|시내|군내)(?:\s*(?:전지역|전역|전체))?$/.test(text.trim())) {
    return requested.at(-1) === addressRegions.at(-1);
  }
  const strongest = requested.at(-1)!;
  if (allowLocalReference && requested.length>1 && addressRegions.length>1 &&
      requested[0]!==addressRegions[0] && !regions.includes(requested[0])) return false;
  if (text.includes(strongest+" 제외") || text.includes(strongest+"제외")) return false;
  // A named city/province is informative for an address within it. A provincial substring is not.
  return regions.includes(strongest) ||
    (requested.length > 1 && regions.includes(requested[0]) &&
      (!regions.some(r=>seoulDistricts.has(r)) || !seoulDistricts.has(strongest)));
}

export type SupportQuery = {
  origin:string;destination:string;position:SupportPosition|null;vehicle:"any"|"wheelchair"|"slope"|"lift";
  eligibility:string;keyword:string;
};

export function matchSupportCenters(centers:SupportCenter[], query:SupportQuery):SupportMatch[] {
  const origin = supportRegion(query.origin || (query.position ? supportAreaForPosition(query.position) : ""));
  const destination = supportRegion(query.destination);
  const includes = (text:string|null, keyword:string) => (text??"").replace(/\s+/g,"").toLowerCase().includes(keyword.replace(/\s+/g,"").toLowerCase());
  const matches:SupportMatch[] = [];
  for (const center of centers) {
    const address = supportRegion(center.address ?? "");
    if (query.keyword && !includes(center.name,query.keyword) && !includes(center.address,query.keyword)) continue;
    if (query.eligibility && !includes(center.eligibility,query.eligibility)) continue;
    const hasWheelchair = (center.slope??0)>0 || (center.lift??0)>0 || includes(center.vehicleTypes,"휠체어");
    if ((query.vehicle==="slope" && !(center.slope && center.slope>0)) ||
        (query.vehicle==="lift" && !(center.lift && center.lift>0)) ||
        (query.vehicle==="wheelchair" && !hasWheelchair)) continue;
    const startsInside = areaMatches(center.inside,origin,center.address,true);
    const mentionOrigin = origin.length>0 && origin.at(-1)===address.at(-1);
    // A listed out-of-area destination never qualifies a center as a pickup provider.
    if (origin.length && !startsInside && !mentionOrigin) continue;
    const localDestination = areaMatches(center.inside,destination,center.address,true);
    const outsideDestination = areaMatches(center.outside,destination,center.address) ||
      (center.id===supportOperator.id && destination.some(r=>r==="경기도"||r==="인천광역시"));
    if (destination.length && !origin.length && !localDestination && !outsideDestination) continue;
    if (destination.length && startsInside && !localDestination && !outsideDestination && center.outside &&
        /^(?:없음|해당사항 없음|해당 없음|해당없음)$/.test(center.outside)) continue;
    const area = startsInside && (!query.destination || localDestination) ? "recorded"
      : startsInside && outsideDestination ? "conditional" : "unknown";
    const p = supportPosition(center.position);
    const q = query.position;
    const distanceKm = p && q ? 111.2*Math.hypot((p[0]-q[0])*Math.cos(q[1]*Math.PI/180),p[1]-q[1]) : null;
    matches.push({center,area,distanceKm});
  }
  const rank = {recorded:0,conditional:1,unknown:2};
  return matches.sort((a,b)=>rank[a.area]-rank[b.area] ||
    (a.distanceKm??Infinity)-(b.distanceKm??Infinity) || a.center.name.localeCompare(b.center.name,"ko")).slice(0,10);
}

export function isSupportQuestion(message:string) {
  return /이동지원|장애인\s*콜택시|장애인\s*택시|(?:리프트|슬로프)형.*(?:차량|센터)|휠체어.*(?:차량|다른\s*(?:방법|수단))|(?:차량|배차).*(?:예약|탑승|신청)/.test(message);
}
