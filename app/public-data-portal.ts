import type { SupportCenter } from "./mobility-support";

const endpoints = {
  facility:"https://apis.data.go.kr/B554287/DisabledPersonConvenientFacility/getFacInfoOpenApiJpEvalInfoList",
  canopy:"https://api.odcloud.kr/api/15082999/v1/uddi:9c957a2a-5275-4d6d-a2ff-9186524408fd",
  centers:"https://api.data.go.kr/openapi/tn_pubr_public_tfcwker_mvmn_cnter_api",
} as const;
type Dataset = keyof typeof endpoints;
const cooldown = new Map<Dataset,number>();
const DAY = 86_400_000;
const clean = (v:unknown) => {
  const text = typeof v==="string" || typeof v==="number" ? String(v).trim() : "";
  return /^(?:해당\s*없음|[-–]|null)?$/i.test(text) ? null : text;
};
const number = (value:unknown) => {
  const text=clean(value);
  return text && /^\d{1,7}(?:\.\d+)?$/.test(text) ? Number(text) : null;
};
const date = (value:unknown) => {
  const v=clean(value);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0,10)===v ? v : null;
};

async function portal(dataset:Dataset, params:Record<string,string>, request:typeof fetch) {
  const key = process.env.DATA_GO_KR_SERVICE_KEY?.trim();
  if (!key || (cooldown.get(dataset)??0)>Date.now()) throw new Error("Portal unavailable");
  const url = new URL(endpoints[dataset]);
  url.search = new URLSearchParams({...params,serviceKey:/%[a-f\d]{2}/i.test(key) ? decodeURIComponent(key) : key}).toString();
  const response = await request(url,{signal:AbortSignal.timeout(6000),redirect:"error",cache:"no-store"});
  if (response.status===429) {
    const hint=response.headers.get("retry-after");
    const until=hint && /^\d+$/.test(hint) ? Date.now()+Number(hint)*1000 : hint ? Date.parse(hint) : NaN;
    cooldown.set(dataset,Math.max(Date.now()+60_000,Number.isFinite(until)?until:0));
  }
  if (!response.ok) throw new Error("Portal unavailable");
  return response;
}

type Cached<T> = {value:T;collectedAt:string}|null;
function cached<K,T>(loader:(key:K)=>Promise<T>, ttl:number, maxEntries:number) {
  const entries=new Map<K,{expires:number;pending:Promise<Cached<T>>}>();
  return (key:K) => {
    const now=Date.now();
    const old=entries.get(key);
    if (old && old.expires>now) return old.pending;
    if (entries.size>=maxEntries && !entries.has(key)) entries.delete(entries.keys().next().value!);
    const entry={expires:now+ttl,pending:loader(key).then(value=>({value,collectedAt:new Date().toISOString()})).catch(()=>{
      entry.expires=Date.now()+60_000;
      return null;
    })};
    entries.set(key,entry);
    return entry.pending;
  };
}

export const facilityDetailSource="https://www.data.go.kr/data/15092317/openapi.do";
const xml = (body:string, tag:string) =>
  new RegExp("<"+tag+">([^<]{0,2000})</"+tag+">").exec(body)?.[1].trim();

export function normalizeFacilityDetail(body:string, id:string) {
  if (xml(body,"resultCode")!=="0") throw new Error("Facility lookup failed");
  const records=Array.from(body.matchAll(/<servList>([\s\S]*?)<\/servList>/g), m=>m[1])
    .filter(record=>xml(record,"srvInstId")===id||xml(record,"wfcltId")===id);
  if (!records.length) return [];
  return [...new Set(records.flatMap(record=>xml(record,"evalInfo")?.split(",").map(item=>item.trim()).filter(Boolean)??[]))];
}

export async function fetchFacilityDetail(id:string, request=fetch) {
  if (!/^\d{10}-\d-\d{8}$/.test(id)) return [];
  const response=await portal("facility",{wfcltId:id},request);
  return normalizeFacilityDetail(await response.text(),id);
}
export const cachedFacilityDetail=cached(fetchFacilityDetail,DAY,128);

export type CanopyExit={id:string;exit:number;width:number|null;canopy:string|null;date:string|null;
  source:string;conflict:boolean};
export const canopySource="https://www.data.go.kr/data/15082999/fileData.do";

export function normalizeCanopy(rows:unknown[], station:string):CanopyExit[] {
  const exits=new Map<number,CanopyExit>();
  for (const entry of rows) {
    if (!entry || typeof entry!=="object") throw new Error("Invalid canopy schema");
    const row=entry as Record<string,unknown>;
    if (!("역명" in row) || !("호선" in row) || !("출입구 번호" in row)) throw new Error("Invalid canopy schema");
    if (clean(row["역명"])!==station || !/^(2|2호선)$/.test(clean(row["호선"])??"")) continue;
    const exit=number(row["출입구 번호"]);
    if (exit===null||!Number.isInteger(exit)||exit<1) continue;
    const previous=exits.get(exit);
    const current={id:station+"-2-"+exit,exit,width:number(row["출입구폭(m)"]),canopy:clean(row["캐노피 종류"]),
      date:date(row["데이터기준일자"])??"2026-08-31",source:canopySource,conflict:false};
    if (previous && (previous.conflict || previous.width!==current.width || previous.canopy!==current.canopy)) {
      current.width=null;current.canopy=null;current.conflict=true;
    }
    exits.set(exit,current);
  }
  return [...exits.values()].sort((a,b)=>a.exit-b.exit);
}

export async function fetchCanopies(station:string, request=fetch) {
  const response=await portal("canopy",{page:"1",perPage:"100","cond[역명::EQ]":station},request);
  const body=await response.json();
  if (!Array.isArray(body.data)||!Number.isInteger(body.matchCount)||body.matchCount!==body.data.length) {
    throw new Error("Incomplete canopy results");
  }
  return normalizeCanopy(body.data,station);
}
export const cachedCanopies=cached(fetchCanopies,DAY,8);

function phoneLinks(value:unknown) {
  return [...new Set((clean(value)??"").split(/\s*[+,;/]\s*/)
    .filter(part=>/^[\d() -]+$/.test(part)).map(part=>part.replace(/\D/g,""))
    .filter(part=>/^(?:0[1-9]\d{7,9}|1[568]\d{6})$/.test(part)))];
}
function website(value:unknown) {
  const raw=clean(value);
  if (!raw || /[\s\\]/.test(raw)) return null;
  try {
    const url=new URL(raw.startsWith("www.")?"https://"+raw:raw);
    return (url.protocol==="https:"||url.protocol==="http:") && url.hostname.includes(".") &&
      !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
export function normalizeCenter(row:Record<string,unknown>):SupportCenter|null {
  const name=clean(row.tfcwkerMvmnCnterNm);
  if (!name) return null;
  const address=clean(row.rdnmadr)??clean(row.lnmadr);
  const lat=number(row.latitude), lon=number(row.longitude);
  return {id:[name,address,clean(row.insttCode)].filter(Boolean).join("|"),name,address,
    position:lat!==null&&lon!==null&&lat>=32&&lat<=39&&lon>=124&&lon<=132?[lon,lat]:null,
    total:number(row.carHoldCo),slope:number(row.slopeVhcleCo),lift:number(row.liftVhcleCo),vehicleTypes:clean(row.carHoldKnd),
    phones:phoneLinks(row.rceptPhoneNumber),website:website(row.rceptItnadr),app:clean(row.appSvcNm),advance:clean(row.beffatResvePd),
    reservationWeekday:[clean(row.weekdayRceptOpenHhmm),clean(row.weekdayRceptColseHhmm)],
    reservationWeekend:[clean(row.wkendRceptOpenHhmm),clean(row.wkendRceptCloseHhmm)],
    operationWeekday:[clean(row.weekdayOperOpenHhmm),clean(row.weekdayOperColseHhmm)],
    operationWeekend:[clean(row.wkendOperOpenHhmm),clean(row.wkendOperCloseHhmm)],
    eligibility:clean(row.useTrget),restrictions:clean(row.useLmtt),inside:clean(row.insideOpratArea),outside:clean(row.outsideOpratArea),
    fare:clean(row.useCharge),agency:clean(row.institutionNm),date:date(row.referenceDate)};
}

export async function fetchCenters(request=fetch) {
  const pageSize=100;
  let total:number|undefined;
  let received=0;
  const centers=new Map<string,SupportCenter>();
  for (let page=1; page<=Math.ceil((total??pageSize)/pageSize); page++) {
    const response=await portal("centers",{pageNo:String(page),numOfRows:String(pageSize),type:"json"},request);
    const data=await response.json();
    const body=data?.body;
    const count=number(body?.totalCount);
    if (data?.header?.resultCode!=="00"||count===null||!Number.isInteger(count)||count>1000||
        (total!==undefined&&count!==total)||number(body.pageNo)!==page) throw new Error("Invalid center paging");
    total=count;
    const list=body.items?.item??[];
    const rows=Array.isArray(list)?list:[list];
    if (rows.length!==Math.min(pageSize,total-received)) throw new Error("Incomplete center page");
    received+=rows.length;
    for (const row of rows) {
      const center=row&&typeof row==="object"?normalizeCenter(row):null;
      if (!center) throw new Error("Invalid center row");
      const previous=centers.get(center.id);
      if (!previous || (center.date??"")>(previous.date??"")) centers.set(center.id,center);
    }
  }
  return [...centers.values()];
}
const centersCache=cached(()=>fetchCenters(),DAY,1);
export const cachedCenters=()=>centersCache("all");
