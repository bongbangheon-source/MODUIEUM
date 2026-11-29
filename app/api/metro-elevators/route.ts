import { fetchMetroElevators, type MetroStation, type MetroElevatorResult } from "../../metro-elevators";

export const runtime = "nodejs";
const cache = new Map<MetroStation, {expires: number; pending: Promise<MetroElevatorResult>}>();

export async function GET(request: Request) {
  const station = new URL(request.url).searchParams.get("station");
  if (station !== "0240" && station !== "0241") return Response.json({error: "지원하지 않는 역입니다."}, {status: 400});
  const now = Date.now();
  let entry = cache.get(station);
  if (!entry || now >= entry.expires) {
    entry = {expires: now + 300_000, pending: fetchMetroElevators(station)};
    cache.set(station, entry);
  }
  try {
    return Response.json(await entry.pending, {headers: {"Cache-Control": "no-store"}});
  } catch {
    if (cache.get(station) === entry) entry.expires = Math.min(entry.expires, now + 30_000);
    return Response.json({error: "승강기 가동 상태를 확인하지 못했습니다."},
      {status: 503, headers: {"Cache-Control": "no-store"}});
  }
}
