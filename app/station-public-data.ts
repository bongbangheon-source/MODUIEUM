import type { MetroStation } from "./metro-elevators";
import canopy from "../data/phase1/sinchon-expansion/phase8/public_accessibility_data.json" with {type:"json"};

const stations = {"0240":"신촌", "0241":"이대"};
const portal = "https://data.seoul.go.kr";
const sheetLink = (id: string) => portal + "/dataList/" + id + "/S/1/datasetView.do";
export const stationSources = {restrooms:sheetLink("OA-22500"), closures:sheetLink("OA-22122")};
type Row = Record<string,string>;

export function parsePublicSheet(body: string): Row[] {
  const list = /\blist\s*:\s*(\[[\s\S]*\])\s*}\s*$/.exec(body)?.[1];
  const total = /\btotalCount\s*:\s*(\d+)/.exec(body)?.[1];
  if (!list || total === undefined || !/\bresult\s*:\s*"ok"/.test(body)) throw new Error("Unrecognized sheet");
  // Preserve quoted values verbatim while quoting the sheet's bare keys.
  const json = list.replace(/"(?:\\.|[^"\\])*"|([A-Za-z_]\w*)\s*:|,\s*(?=\])/g,
    (token, key: string | undefined) => key ? JSON.stringify(key) + ":" : token.startsWith(",") ? "" : token);
  const rows: Row[] = JSON.parse(json);
  if (rows.length !== Number(total) || rows.some(row => !row || typeof row !== "object" ||
      Array.isArray(row) || Object.values(row).some(value => typeof value !== "string"))) throw new Error("Incomplete sheet");
  return rows;
}

async function sheet(id: string, request: typeof fetch) {
  const params = new URLSearchParams({infId:id, srvType:"S", serviceKind:"1",
    onepagerow:"350", pageNo:"1", ssUserId:"SAMPLE_VIEW"});
  const response = await request(portal + "/dataList/dataView.do?" + params, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(6000), cache:"no-store",
    headers:{"X-Requested-With":"XMLHttpRequest", Referer:sheetLink(id)},
    body:new URLSearchParams({browser1:"chrome", version:"140"}),
  });
  if (!response.ok) throw new Error("Sheet unavailable");
  return parsePublicSheet(await response.text());
}

function validDate(value?: string) {
  const day = /^(\d{4}-\d{2}-\d{2})(?:\s|$)/.exec(value ?? "")?.[1];
  if (!day) return null;
  const time = new Date(day);
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0,10) === day ? day : null;
}

export function stationClosure(row: Row, day: string) {
  const starts = validDate(row.BGNG_YMD), ends = validDate(row.END_YMD);
  const location = row.CLSG_PLC?.trim() || null;
  const exit = /^(\d{1,2})번\s*(?:출입구|출구)$/.exec(location ?? "")?.[1] ?? null;
  const active = starts && ends && starts <= ends ? starts <= day && day <= ends : null;
  return {exit, active, starts, ends, location, reason:row.CLSG_RSN || null, detour:row.RPLC_PATH || null};
}

export async function fetchStationPublicData(station: MetroStation, request = fetch, now = new Date()) {
  const day = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Seoul"}).format(now);
  const name = stations[station];
  const [toilets, works] = await Promise.allSettled([sheet("OA-22500",request),sheet("OA-22122",request)]);
  const restrooms = toilets.status === "fulfilled" ? toilets.value
    .filter(row => row.STATION_NAME === name && row.LINE_NAME === "2호선" && row.CATEGORY === "공중화장실(장애인)")
    .map(row => ({id:row.SN, location:row.DETAIL_LOCATION || null, gate:row.GATE_TYPE || null,
      exit:row.EXIT_NUMBER || null, hours:row.OPENING_HOURS || null, dataDate:validDate(row.DATA_DATE)})) : null;
  const closures = works.status === "fulfilled" ? works.value
    .filter(row => row.SBWY_STNS_NM === name && row.LINE === "2호선")
    .map(row => stationClosure(row,day)).filter(row => row.active !== false) : null;
  const exits = canopy.observations.filter(item => item.property === "recorded_external_entrance_width" &&
    item.rawRecord && "station" in item.rawRecord && item.rawRecord.station === name && item.rawRecord.line === "2")
    .map(item => ({id:item.id, exit:item.rawRecord?.exitNumber, width:item.value,
      canopy:item.rawRecord && "canopyType" in item.rawRecord ? item.rawRecord.canopyType : null,
      date:item.observedAt, source:item.sourceUrl}));
  return {station, restrooms, closures, exits, fetchedAt:now.toISOString(), sources:stationSources,
    sourceCounts:{restrooms:toilets.status === "fulfilled" ? toilets.value.length : null,
      closures:works.status === "fulfilled" ? works.value.length : null}};
}

export type StationPublicData = Awaited<ReturnType<typeof fetchStationPublicData>>;

export function hasActiveExitClosure(data: StationPublicData, exit: string) {
  return data.closures?.some(item => item.active === true && item.exit === exit) ?? false;
}

const stationCache = new Map<MetroStation,{expires:number; promise:Promise<StationPublicData>}>();
export async function cachedStationPublicData(station: MetroStation) {
  const now = Date.now();
  let entry = stationCache.get(station);
  if (!entry || entry.expires <= now) {
    entry = {expires:now+300_000,promise:fetchStationPublicData(station)};
    stationCache.set(station, entry);
  }
  const data = await entry.promise;
  if (data.restrooms === null || data.closures === null) entry.expires = Math.min(entry.expires,now+30_000);
  return data;
}
