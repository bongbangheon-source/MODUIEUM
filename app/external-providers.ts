import { createHash } from "node:crypto";
import type { Position } from "./network";

export type ExternalProvider = "ors" | "valhalla";
export type ExternalProfile = "walk" | "wheelchair";
export type ExternalStatus = "ok" | "unconfigured" | "invalid_input" | "busy" | "auth_error"
  | "rate_limited" | "timeout" | "network_error" | "http_error" | "no_route" | "invalid_response";

export type ExternalSegmentEvidence = {
  startIndex: number;
  endIndex: number;
  source: "provider";
  surface: string | null;
  smoothness: string | null;
  incline: string | null;
  kerb: string | null;
  steps: boolean | null;
  widthMeters: number | null;
  access: string | null;
  wayType: string | null;
  osmWayId: string | null;
};

export type ExternalRoute = {
  routeId: string;
  provider: ExternalProvider;
  profile: ExternalProfile;
  origin: Position;
  destination: Position;
  geometry: Position[];
  distanceMeters: number;
  durationSeconds: number;
  attribution: string;
  providerGraphVersion: string | null;
  sourceTimestamp: string;
  pedestrianStatus: "provider_candidate";
  wheelchairStatus: "unknown" | "provider_candidate" | "provider_preference";
  segmentEvidence: ExternalSegmentEvidence[];
  warnings: string[];
  rawResponseReference: string | null;
};

export type ExternalResult = {
  provider: ExternalProvider;
  profile: ExternalProfile;
  status: ExternalStatus;
  httpStatus?: number;
  providerErrorCode?: number | string;
  elapsedMs: number;
  attempted: boolean;
  timestamp: string;
  routes: ExternalRoute[];
  cacheHit?: boolean;
  retryAfterMs?: number;
};

export type ExternalSettings = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  cacheTtlMs?: number;
  maxConcurrent?: number;
  orsApiKey?: string;
  valhallaBaseUrl?: string;
  valhallaClientId?: string;
  alternatives?: number;
};

type Parsed = Pick<ExternalResult, "status" | "routes" | "httpStatus" | "providerErrorCode" | "retryAfterMs">;
type JsonObject = Record<string, unknown>;
type Transport = {
  cache: Map<string, { expires: number; result: ExternalResult }>;
  active: Record<ExternalProvider, number>;
  cooldown: Map<string,number>;
  demoNextRequest: number;
};

const orsBase = "https://api.heigit.org/openrouteservice/v2/directions";
const transports = new WeakMap<typeof fetch, Transport>();
const emptyObject: JsonObject = {};
const attribution = {
  ors: "© openrouteservice by HeiGIT | Data from OpenStreetMap contributors",
  valhalla: "Valhalla | © OpenStreetMap contributors",
};
const surfaces: Record<number, string> = {
  1:"paved", 2:"unpaved", 3:"asphalt", 4:"concrete", 6:"metal", 7:"wood", 8:"compacted",
  10:"gravel", 11:"dirt", 12:"ground", 13:"ice", 14:"paving_stones", 15:"sand", 17:"grass",
};
const wayTypes: Record<number, string> = {
  1:"state_road", 2:"road", 3:"street", 4:"path", 5:"track", 6:"cycleway", 7:"footway", 8:"steps",
};
const grades: Record<number, string> = {
  [-5]:">=16% decline", [-4]:"10% to <16% decline", [-3]:"7% to <10% decline",
  [-2]:"4% to <7% decline", [-1]:"1% to <4% decline", 0:"0% to <1%",
  1:"1% to <4%", 2:"4% to <7%", 3:"7% to <10%", 4:"10% to <16%", 5:">=16%",
};
const restrictions = [[1,"no"], [2,"customers"], [4,"destination"], [8,"delivery"],
  [16,"private"], [32,"permissive"], [64,"permit"]] as const;

function object(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : emptyObject;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isPosition(value: unknown): value is Position {
  return Array.isArray(value) && value.length === 2
    && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180
    && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bounded(value: number | undefined, fallback: number, min: number, max: number) {
  return value !== undefined && Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function text(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= 160 ? value : null;
}

function timestampFrom(value: unknown, fallback: string) {
  const epochMillis = number(value);
  if (epochMillis === null || epochMillis <= 0 || epochMillis > 8640000000000000) return fallback;
  return new Date(epochMillis).toISOString();
}

function routesFrom(body: JsonObject, provider: ExternalProvider, profile: ExternalProfile,
  origin: Position, destination: Position, timestamp: string): ExternalRoute[] {
  const features = provider === "ors" ? array(body.features) : array(body.routes);
  const metadata = object(body.metadata);
  const engine = object(metadata.engine);
  const version = provider === "ors" ? text(engine.graph_date) ?? text(engine.graph_build_date) : text(body.data_version);
  const routes: ExternalRoute[] = [];

  for (const item of features.slice(0, 4)) {
    const feature = object(item);
    if (provider === "ors" && feature.type !== "Feature") continue;
    const properties = object(feature.properties);
    const summary = object(properties.summary);
    const geometry = object(feature.geometry);
    const coordinates = array(geometry.coordinates);
    const distanceMeters = number(provider === "ors" ? summary.distance : feature.distance);
    const durationSeconds = number(provider === "ors" ? summary.duration : feature.duration);
    if (geometry.type !== "LineString" || coordinates.length < 2 || coordinates.length > 20000
      || !coordinates.every(isPosition) || distanceMeters === null || distanceMeters <= 0
      || durationSeconds === null || durationSeconds < 0) continue;
    const segmentEvidence = provider === "ors" ? orsEvidence(object(properties.extras), coordinates.length) : [];
    const warnings = array(properties.warnings).map((warning) => number(object(warning).code))
      .filter((code): code is number => code !== null).map((code) => `ors_warning_${code}`);
    if (provider === "valhalla" && profile === "wheelchair") warnings.push("wheelchair_costing_preference");
    routes.push({
      routeId: `${provider}-${digest([profile, coordinates]).slice(0, 24)}`,
      provider, profile, origin, destination, geometry: coordinates, distanceMeters, durationSeconds,
      attribution: attribution[provider], providerGraphVersion: version,
      sourceTimestamp: timestampFrom(metadata.timestamp, timestamp),
      pedestrianStatus: "provider_candidate",
      wheelchairStatus: profile === "walk" ? "unknown" : provider === "ors" ? "provider_candidate" : "provider_preference",
      segmentEvidence, warnings, rawResponseReference: null,
    });
  }
  return routes;
}

function orsEvidence(extras: JsonObject, points: number): ExternalSegmentEvidence[] {
  const evidence: ExternalSegmentEvidence[] = [];
  // Keep each provider's interval boundaries. The validator can combine overlapping attributes.
  for (const [names, attribute] of [
    [["surface"], "surface"], [["steepness"], "incline"], [["waytype", "waytypes"], "wayType"],
    [["osmId", "osmid"], "osmWayId"], [["roadaccessrestrictions"], "access"],
  ] as const) {
    const group = names.map((name) => extras[name]).find((value) => value !== undefined);
    for (const interval of array(object(group).values).slice(0, points)) {
      const [startIndex, endIndex, value] = array(interval).map(number);
      if (startIndex == null || endIndex == null || value == null || !Number.isSafeInteger(value)
        || !Number.isInteger(startIndex) || !Number.isInteger(endIndex)
        || startIndex < 0 || endIndex <= startIndex || endIndex >= points) continue;
      const entry: ExternalSegmentEvidence = {
        startIndex, endIndex, source: "provider", surface: null, smoothness: null, incline: null,
        kerb: null, steps: null, widthMeters: null, access: null, wayType: null, osmWayId: null,
      };
      if (attribute === "surface") entry.surface = surfaces[value] ?? null;
      if (attribute === "incline") entry.incline = grades[value] ?? null;
      if (attribute === "osmWayId" && value > 0) entry.osmWayId = String(value);
      if (attribute === "wayType") {
        entry.wayType = wayTypes[value] ?? null;
        if (entry.wayType !== null) entry.steps = value === 8;
      }
      if (attribute === "access" && value >= 0 && value <= 127) {
        const flags = restrictions.filter(([flag]) => Boolean(value & flag)).map(([, name]) => name);
        entry.access = flags.length ? flags.join(";") : null;
      }
      if (entry[attribute] !== null) evidence.push(entry);
    }
  }
  return evidence;
}

function valhallaEndpoint(base: string | undefined) {
  if (!base?.trim()) return undefined;
  try {
    const url = new URL(base);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:"))
      || url.username || url.password || url.search || url.hash) return undefined;
    url.pathname = url.pathname.replace(/\/+$/, "") + "/route";
    return url;
  } catch {
    return undefined;
  }
}

function requestDetails(
  provider: ExternalProvider, profile: ExternalProfile, origin: Position, destination: Position,
  settings: ExternalSettings,
) {
  const alternatives = bounded(settings.alternatives, 0, 0, 2);
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (provider === "ors") {
    const key = (settings.orsApiKey ?? (process.env.OPENROUTESERVICE_API_KEY?.trim() || process.env.ORS_API_KEY))?.trim();
    if (!key) return undefined;
    headers.Authorization = key;
    headers.Accept = "application/geo+json";
    const extraInfo = ["steepness", "surface", "waytype"];
    if (profile === "wheelchair") extraInfo.push("osmid", "roadaccessrestrictions");
    const body = {
      coordinates: [origin, destination], units: "m", elevation: false, extra_info: extraInfo,
      ...(profile === "wheelchair" ? { options: { avoid_features: ["steps"] } } : {}),
      ...(alternatives ? { alternative_routes: { target_count: alternatives } } : {}),
    };
    const orsProfile = profile === "walk" ? "foot-walking" : "wheelchair";
    return { endpoint: `${orsBase}/${orsProfile}/geojson`, body, headers, demo: false };
  }

  const endpoint = valhallaEndpoint(settings.valhallaBaseUrl ?? process.env.VALHALLA_BASE_URL);
  if (!endpoint) return undefined;
  const demo = /^valhalla\d*\.openstreetmap\.de$/.test(endpoint.hostname);
  const clientId = (settings.valhallaClientId ?? process.env.VALHALLA_CLIENT_ID)?.trim();
  if (demo && !clientId) return undefined;
  if (clientId) headers["X-Client-Id"] = clientId;
  const body = {
    locations: [origin, destination].map(([lon, lat]) => ({ lat, lon })),
    costing: "pedestrian", format: "osrm", shape_format: "geojson",
    ...(profile === "wheelchair" ? { costing_options: { pedestrian: { type: "wheelchair" } } } : {}),
    ...(alternatives ? { alternates: alternatives } : {}),
  };
  return { endpoint: endpoint.href, body, headers, demo };
}

function responseError(provider: ExternalProvider, body: JsonObject, httpStatus: number) {
  const code = provider === "ors" ? number(object(body.error).code) : number(body.error_code) ?? text(body.code);
  const knownNoRoute = (provider === "ors" && (code === 2009 || code === 2010))
    || (provider === "valhalla" && (code === "NoRoute" || code === "NoSegment"
      || code === 170 || code === 171 || code === 442));
  if (httpStatus === 401 || httpStatus === 403) return { status: "auth_error" as const };
  if (httpStatus === 429) return { status: "rate_limited" as const };
  if (knownNoRoute) return { status: "no_route" as const, providerErrorCode: code ?? undefined };
  if (httpStatus >= 400) return { status: "http_error" as const, providerErrorCode: code ?? undefined };
  return undefined;
}

async function attempt(
  fetchImpl: typeof fetch, details: NonNullable<ReturnType<typeof requestDetails>>,
  provider: ExternalProvider, profile: ExternalProfile, origin: Position, destination: Position,
  timestamp: string, signal: AbortSignal,
): Promise<Parsed> {
  let httpStatus: number | undefined;
  try {
    const response = await fetchImpl(details.endpoint, {
      method: "POST", headers: details.headers, body: JSON.stringify(details.body),
      signal, redirect: "error", cache: "no-store",
    });
    httpStatus = response.status;
    if(httpStatus===429){
      const hint=response.headers.get("Retry-After")?.trim();
      const ms=hint&&/^\d+$/.test(hint)?Number(hint)*1000:hint?Date.parse(hint)-Date.now():NaN;
      const retryAfterMs=Number.isFinite(ms)?Math.max(1000,Math.min(120000,ms)):30000;
      return {status:"rate_limited",routes:[],httpStatus,retryAfterMs};
    }
    if (httpStatus === 401 || httpStatus === 403 || httpStatus >= 500) {
      return { ...responseError(provider, emptyObject, httpStatus)!, routes: [], httpStatus };
    }
    let body: JsonObject;
    try {
      body = object(await response.json());
    } catch {
      if (signal.aborted) return { status: "timeout", routes: [], httpStatus };
      return { status: response.ok ? "invalid_response" : "http_error", routes: [], httpStatus };
    }
    const error = responseError(provider, body, httpStatus);
    if (error) return { ...error, routes: [], httpStatus };
    const features = provider === "ors" && body.type === "FeatureCollection" ? body.features
      : provider === "valhalla" && body.code === "Ok" ? body.routes : null;
    if (!Array.isArray(features)) return { status: "invalid_response", routes: [], httpStatus };
    const routes = routesFrom(body, provider, profile, origin, destination, timestamp);
    const status = routes.length ? "ok" : features.length ? "invalid_response" : "no_route";
    return { status, routes, httpStatus };
  } catch {
    return { status: signal.aborted ? "timeout" : "network_error", routes: [], httpStatus };
  }
}

/** Call from a server with trusted provider settings. Never pass client-controlled endpoints or keys. */
export async function requestExternal(
  provider: ExternalProvider, profile: ExternalProfile, origin: Position, destination: Position,
  settings: ExternalSettings = {},
): Promise<ExternalResult> {
  const started = performance.now();
  const timestamp = new Date().toISOString();
  function result(parsed: Parsed, attempted = false): ExternalResult {
    return { provider, profile, timestamp, attempted, elapsedMs: performance.now() - started, ...parsed };
  }
  if ((provider !== "ors" && provider !== "valhalla") || (profile !== "walk" && profile !== "wheelchair")
    || !isPosition(origin) || !isPosition(destination)
    || (origin[0] === destination[0] && origin[1] === destination[1])) {
    return result({ status: "invalid_input", routes: [] });
  }
  const details = requestDetails(provider, profile, origin, destination, settings);
  if (!details) return result({ status: "unconfigured", routes: [] });

  const fetchImpl = settings.fetchImpl ?? globalThis.fetch;
  let transport = transports.get(fetchImpl);
  if (!transport) {
    transport = { cache: new Map(), active: { ors: 0, valhalla: 0 }, cooldown:new Map(), demoNextRequest: 0 };
    transports.set(fetchImpl, transport);
  }
  const ttl = bounded(settings.cacheTtlMs, 30000, 0, 300000);
  // Cache lookup contains only a digest of normalized arguments and never exposes the key.
  const key = ttl ? digest([details.endpoint, details.body, details.headers]) : "";
  const cached = ttl ? transport.cache.get(key) : undefined;
  if (cached && cached.expires > Date.now()) {
    return { ...structuredClone(cached.result), attempted: false, cacheHit: true, elapsedMs: performance.now() - started };
  }

  const serviceKey=digest([provider,new URL(details.endpoint).origin,details.headers]);
  const cooldown=(transport.cooldown.get(serviceKey)??0)-Date.now();
  if(cooldown>0)return result({status:"rate_limited",routes:[],retryAfterMs:cooldown});
  transport.cooldown.delete(serviceKey);
  const activeLimit = details.demo ? 1 : bounded(settings.maxConcurrent, 2, 1, 8);
  if (transport.active[provider] >= activeLimit || (details.demo && Date.now() < transport.demoNextRequest)) {
    return result({ status: "busy", routes: [] });
  }
  if (details.demo) transport.demoNextRequest = Date.now() + 1100;
  transport.active[provider]++;

  const retries = details.demo ? 0 : bounded(settings.retries, 0, 0, 1);
  const controller = new AbortController();
  const timeoutMs = bounded(settings.timeoutMs, 4500, 10, 15000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Parsed>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: "timeout", routes: [] });
    }, timeoutMs);
  });
  const perform = async () => {
    let parsed = await attempt(fetchImpl, details, provider, profile, origin, destination, timestamp, controller.signal);
    if (retries && !controller.signal.aborted
      && (parsed.status === "network_error" || (parsed.status === "http_error" && (parsed.httpStatus ?? 0) >= 500))) {
      parsed = await attempt(fetchImpl, details, provider, profile, origin, destination, timestamp, controller.signal);
    }
    return parsed;
  };

  try {
    const response = result(await Promise.race([perform(), deadline]), true);
    if(response.status==="rate_limited"&&response.retryAfterMs!==undefined){
      if(transport.cooldown.size>=64){
        const oldest=transport.cooldown.keys().next().value;
        if(oldest!==undefined)transport.cooldown.delete(oldest);
      }
      transport.cooldown.set(serviceKey,Date.now()+response.retryAfterMs);
    }
    if (ttl && response.status === "ok") {
      if (transport.cache.size >= 128) {
        const oldest = transport.cache.keys().next().value;
        if (oldest !== undefined) transport.cache.delete(oldest);
      }
      transport.cache.set(key, { expires: Date.now() + ttl, result: structuredClone(response) });
    }
    return response;
  } finally {
    clearTimeout(timer);
    transport.active[provider]--;
  }
}
