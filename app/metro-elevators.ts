export const metroStations = {"0240": "신촌역 2호선", "0241": "이대역 2호선"} as const;
export type MetroStation = keyof typeof metroStations;
export const metroSource = "https://data.seoul.go.kr/dataList/OA-15994/S/1/datasetView.do";

export async function fetchMetroElevators(station: MetroStation, request = fetch) {
  const url = new URL("https://data.seoul.go.kr/dataList/dataView.do");
  url.search = new URLSearchParams({
    onepagerow: "1000", srvType: "S", infId: "OA-15994", serviceKind: "1",
    pageNo: "1", ssUserId: "SAMPLE_VIEW", filterCol: "STN_CD", txtFilter: station,
  }).toString();
  const response = await request(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
    headers: {"X-Requested-With": "XMLHttpRequest", Referer: metroSource},
    cache: "no-store", body: new URLSearchParams({browser1: "chrome", version: "140"}),
  });
  if (!response.ok) throw new Error("Metro sheet unavailable");
  const payload = await response.text();
  // The public sheet wraps its rows in a JavaScript object literal.
  const total = /\btotalCount:\s*(\d+)/.exec(payload)?.[1];
  const rows = Array.from(payload.matchAll(/\{\s*STN_CD\s*:[^{}]*\}/g), ([row]) =>
    JSON.parse(row.replace(/([{,]\s*)([A-Z_]+)\s*:/g, '$1"$2":')) as Record<string, unknown>);
  if (!/\bresult:\s*"ok"/.test(payload) || total === undefined || Number(total) !== rows.length ||
      rows.some(row => row.STN_CD !== station || typeof row.ELVTR_SE !== "string")) {
    throw new Error("Unexpected metro sheet response");
  }
  const elevators = new Map<string, {name: string; location: string | null; levels: string | null; status: string}>();
  const field = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
  for (const row of rows) {
    const name = field(row.ELVTR_NM);
    if (row.ELVTR_SE !== "EV" || !name) continue;
    const location = field(row.INSTL_PSTN);
    const levels = field(row.OPR_SEC);
    const sourceStatus = field(row.USE_YN);
    const status = sourceStatus === "사용가능" || sourceStatus === "점검중" || sourceStatus === "운행중지"
      ? sourceStatus : "미확인";
    const id = JSON.stringify([name, location, levels]);
    const previous = elevators.get(id);
    elevators.set(id, {name, location, levels, status: previous && previous.status !== status ? "미확인" : status});
  }
  return {station, source: metroSource, fetchedAt: new Date().toISOString(), observedAt: null,
    elevators: [...elevators.values()]};
}

export type MetroElevatorResult = Awaited<ReturnType<typeof fetchMetroElevators>>;
