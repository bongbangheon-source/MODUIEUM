import type { MetroElevatorResult } from "./metro-elevators";
import type { StationPublicData } from "./station-public-data";

export function stationQuestion(message: string) {
  const topic = /화장실/.test(message) ? "restrooms"
    : /폐쇄|공사/.test(message) ? "closures"
    : /승강기|엘리베이터/.test(message) ? "elevators"
    : /출구|출입구/.test(message) && /이용|휠체어|계단/.test(message) ? "exits" : null;
  if (!topic) return null;
  // Let route requests continue through the existing conditions extractor.
  if (/까지|에서.+(?:까지|으로)|목적지/.test(message) && topic !== "closures") return null;
  const explicit = [ /신촌역/.test(message) ? "0240" : null, /이대역/.test(message) ? "0241" : null ].filter(Boolean);
  if (explicit.length > 1 || /(?:홍대입구|서강대|서울)역|서강대 정문/.test(message)) return null;
  if (!explicit.length && (topic !== "restrooms" || !/(?:지하철|역사|있는\s*역|가까운\s*역|어느\s*역)/.test(message))) return null;
  return {topic, stations:explicit.length ? explicit : ["0240","0241"]} as const;
}

export function explainStation(data: StationPublicData | null, metro: MetroElevatorResult | null,
  topic: NonNullable<ReturnType<typeof stationQuestion>>["topic"]) {
  const station = (data?.station ?? metro?.station) === "0240" ? "신촌역 2호선" : "이대역 2호선";
  if (topic === "restrooms" && data?.restrooms) return {
    text:station + " · " + (data.restrooms.map(row => [row.location,row.hours,row.dataDate].filter(Boolean).join(" · ")).join("; ")
      || "공개 목록에 화장실 정보가 없습니다.") + " 화장실까지의 보행 연결과 현재 이용 상태는 미확인입니다.",
    source:data.sources.restrooms,
  };
  if (topic === "closures" && data?.closures) return {
    text:station + " · " + (data.closures.map(row => [row.location,row.active && row.exit ? "폐쇄 공지 기간" : "범위 또는 기간 확인 필요",
      row.starts,row.ends,row.detour ? "공사 공지 안내 " + row.detour : null].filter(Boolean).join(" · ")).join("; ")
      || "조회한 목록에 해당 역의 현재 폐쇄 공지가 없습니다.") + " 우회 보행 연결과 휠체어 통행 가능 여부는 미확인입니다.",
    source:data.sources.closures,
  };
  if ((topic === "elevators" || topic === "exits") && metro) return {
    text:station + " · " + (metro.elevators.map(row => [row.location ?? row.name,row.levels,row.status].filter(Boolean).join(" · ")).join("; ")
      || "공개 목록에 승강기 정보가 없습니다.") + " 조회 시각 " +
      new Date(metro.fetchedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"}) +
      " (한국시간). 개별 갱신 시각과 출입구 보행 연결은 미확인입니다.",
    source:metro.source,
  };
  return {text:"요청한 역사 시설 자료를 조회하지 못했습니다."};
}
