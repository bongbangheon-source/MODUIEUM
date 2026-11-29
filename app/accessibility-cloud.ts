import { createHash } from "node:crypto";
import { request as httpsRequest } from "node:https";

const origin = "https://accessibility-cloud-v2.freetls.fastly.net";
const sourceRelations = "source,source.license";
const timeoutDefault = 5000;

type Position = readonly [number, number];
type ObjectValue = Record<string, unknown>;
export type CloudWheelchair = "accessible" | "partially_accessible" | "inaccessible" | "unknown";
export type CloudStatus = "ok" | "empty" | "missing_token" | "invalid_query" | "bad_request" | "auth_error"
  | "rate_limited" | "server_error" | "http_error" | "timeout" | "network_error" | "invalid_response" | "busy";

export type CloudQuery = {
  center: Position;
  radiusMeters?: number;
  limit?: number;
  skip?: number;
};

export type CloudSource = {
  id: string | null;
  name: string | null;
  licenseName: string | null;
  licenseUrl: string | null;
  importId: string | null;
  updatedAt: string | null;
  publicDisplayAllowed: boolean;
};

export type CloudEntrance = {
  id: string | null;
  name: string | null;
  position: Position | null;
  isMainEntrance: boolean | null;
  isLevel: boolean | null;
  fixedRamp: boolean | null;
  removableRamp: boolean | null;
  steps: number | null;
  doorWidthMeters: number | null;
};

export type CloudPlace = {
  id: string;
  originalId: string | null;
  name: string | null;
  category: string | null;
  address: string | null;
  position: Position | null;
  wheelchair: CloudWheelchair;
  wheelchairConflict: boolean;
  entranceCount: number | null;
  entrances: CloudEntrance[];
  hasAccessibility: boolean;
  sourceId: string | null;
  sourceName: string | null;
  licenseName: string | null;
  licenseUrl: string | null;
  sourceUpdatedAt: string | null;
  sourceImportId: string | null;
  publicDisplayAllowed: boolean;
};

type MissingFields = Record<"position" | "name" | "category" | "address" | "wheelchair" | "entrances"
  | "source" | "license" | "sourceUpdatedAt", number>;
export type CloudResult = {
  status: CloudStatus;
  attempted: boolean;
  cacheHit: boolean;
  fetchedAt: string;
  elapsedMs: number;
  httpStatus: number | null;
  returnedCount: number | null;
  totalCount: number | null;
  accessibilityCount: number | null;
  wheelchairCount: number | null;
  entrancePlaceCount: number | null;
  rejectedFeatureCount: number | null;
  missingFields: MissingFields | null;
  retryAfterSeconds: number | null;
  sources: CloudSource[];
  places: CloudPlace[];
};

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;
export type CloudOptions = { token?: string; fetchImpl?: Fetch; timeoutMs?: number; cacheTtlMs?: number };
type State = {
  cache: Map<string, { expires: number; result: CloudResult }>;
  cooldowns: Map<string, number>;
  inFlight: Map<string, Promise<CloudResult>>;
};
const states = new WeakMap<Fetch, State>();
const empty = Object.freeze({});

function object(value: unknown): ObjectValue {
  return value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : empty;
}

function cleanString(value: unknown): string | null {
  return typeof value === "string" ? value.trim().slice(0, 500) || null : null;
}

function displayString(value: unknown): string | null {
  const names = object(value);
  return cleanString(value) ?? cleanString(names.ko) ?? cleanString(names.en)
    ?? Object.values(names).map(cleanString).find((name) => name !== null) ?? null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function position(value: unknown): Position | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lon = number(value[0]);
  const lat = number(value[1]);
  return lon !== null && lat !== null && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? [lon, lat] : null;
}

function pointGeometry(value: unknown): Position | null {
  const geometry = object(value);
  return geometry.type === "Point" ? position(geometry.coordinates) : null;
}

function safeHttpUrl(value: unknown): string | null {
  const text = cleanString(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function recordedDate(value: unknown): string | null {
  const date = cleanString(value);
  if (!date || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(date)) return null;
  return Number.isFinite(Date.parse(date)) ? date : null;
}

function sourceRecord(id: string | null, related: ObjectValue): CloudSource {
  const source = object(id ? object(related.sources)[id] : undefined);
  const licenseId = cleanString(source.licenseId);
  const license = object(licenseId ? object(related.licenses)[licenseId] : undefined);
  const licenseName = displayString(license.name);
  const licenseUrl = safeHttpUrl(license.websiteURL);
  const openLicense = licenseUrl !== null && (
    /^https?:\/\/(?:www\.)?opendatacommons\.org\/licenses\/(?:odbl|by|pddl)\//i.test(licenseUrl)
    || /^https?:\/\/(?:www\.)?creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/|publicdomain\/(?:zero|mark)\/)/i.test(licenseUrl)
  );
  return {
    id, name: displayString(source.name), licenseName, licenseUrl,
    importId: cleanString(source.lastImportId),
    updatedAt: recordedDate(source.lastUpdatedAt) ?? recordedDate(source.updatedAt),
    publicDisplayAllowed: source.isFreelyAccessible === true && source.isDraft === false
      && Boolean(licenseName) && openLicense,
  };
}

function wheelchairResult(accessibility: ObjectValue): {wheelchair: CloudWheelchair; wheelchairConflict: boolean} {
  const grade = accessibility.wheelchairAccessibilityGrade;
  const full = flag(object(accessibility.accessibleWith).wheelchair);
  const partial = flag(object(accessibility.partiallyAccessibleWith).wheelchair);
  const conflict = (grade === "not" && (full === true || partial === true))
    || (grade === "fully" && full === false) || (grade === "partially" && full === true)
    || (grade === "partially" && partial === false);
  if (conflict) return {wheelchair:"unknown",wheelchairConflict:true};
  const wheelchair = grade === "fully" || full === true ? "accessible"
    : grade === "partially" || partial === true ? "partially_accessible"
    : grade === "not" || full === false ? "inaccessible" : "unknown";
  return {wheelchair,wheelchairConflict:false};
}

function entrance(value: unknown): CloudEntrance {
  const entry = object(value);
  const properties = Object.keys(object(entry.properties)).length ? object(entry.properties) : entry;
  const stairs = number(object(properties.stairs).count);
  const stepCount = stairs !== null && stairs >= 0 && Number.isInteger(stairs) ? stairs : null;
  const width = object(object(properties.door).width);
  const widthValue = number(width.value);
  const widthUnit = cleanString(width.unit);
  const doorWidthMeters = widthValue !== null && widthValue > 0 && widthUnit
    ? widthUnit === "m" ? widthValue : widthUnit === "cm" ? widthValue / 100 : null
    : null;
  return {
    id: cleanString(entry._id) ?? cleanString(entry.id), name: displayString(properties.name),
    position: pointGeometry(entry.geometry), isMainEntrance: flag(properties.isMainEntrance),
    isLevel: flag(properties.isLevel), fixedRamp: flag(properties.hasFixedRamp),
    removableRamp: flag(properties.hasRemovableRamp), steps: stepCount, doorWidthMeters,
  };
}

function addressString(value: unknown): string | null {
  const parts = object(value);
  return cleanString(value)
    ?? (["street", "houseNumber", "city", "postcode", "country"].map((key) => displayString(parts[key])).filter(Boolean).join(" ") || null);
}

function placeFrom(value: unknown, source: CloudSource): CloudPlace | null {
  const feature = object(value);
  const props = object(feature.properties);
  const id = cleanString(props._id) ?? cleanString(feature.id);
  if (feature.type !== "Feature" || !id) return null;
  const accessibility = object(props.accessibility);
  const rawEntrances: unknown[] | null = Array.isArray(accessibility.entrances) ? accessibility.entrances
    : Array.isArray(props.entrances) ? props.entrances : null;
  return {
    id, originalId: cleanString(props.originalId), name: displayString(props.name),
    category: cleanString(props.category), address: addressString(props.address),
    position: pointGeometry(feature.geometry), ...wheelchairResult(accessibility),
    entranceCount: rawEntrances?.length ?? null, entrances: rawEntrances?.slice(0, 30).map(entrance) ?? [],
    hasAccessibility: Object.keys(accessibility).length > 0, sourceId: source.id,
    sourceName: source.name, licenseName: source.licenseName, licenseUrl: source.licenseUrl,
    sourceUpdatedAt: recordedDate(props.updatedAt) ?? recordedDate(props.lastUpdatedAt) ?? source.updatedAt,
    sourceImportId: cleanString(props.sourceImportId) ?? source.importId,
    publicDisplayAllowed: source.publicDisplayAllowed,
  };
}

function parsePlaces(value: unknown, maximum: number) {
  const body = object(value);
  if (body.type !== "FeatureCollection" || !Array.isArray(body.features) || body.features.length > maximum) return null;
  const related = object(body.related);
  const sources = new Map<string | null, CloudSource>();
  const places: CloudPlace[] = [];
  for (const feature of body.features) {
    const sourceId = cleanString(object(object(feature).properties).sourceId);
    const source = sources.get(sourceId) ?? sourceRecord(sourceId, related);
    const place = placeFrom(feature, source);
    if (!place) continue;
    sources.set(sourceId, source);
    places.push(place);
  }
  if (body.features.length && !places.length) return null;
  const considered = (isMissing: (place: CloudPlace) => boolean) => places.filter(isMissing).length;
  return {
    status: body.features.length ? "ok" as const : "empty" as const,
    returnedCount: body.features.length, totalCount: number(body.totalFeatureCount),
    accessibilityCount: considered((place) => place.hasAccessibility),
    wheelchairCount: considered((place) => place.wheelchair !== "unknown"),
    entrancePlaceCount: considered((place) => place.entrances.length > 0),
    rejectedFeatureCount: body.features.length - places.length,
    missingFields: {
      position: considered((place) => place.position === null), name: considered((place) => place.name === null),
      category: considered((place) => place.category === null), address: considered((place) => place.address === null),
      wheelchair: considered((place) => place.wheelchair === "unknown"),
      entrances: considered((place) => !place.entrances.length), source: considered((place) => !place.sourceName),
      license: considered((place) => !place.licenseName), sourceUpdatedAt: considered((place) => !place.sourceUpdatedAt),
    },
    places, sources: [...sources.values()],
  };
}

// Use a direct server transport so framework fetch tracing cannot record the authenticated URL.
const serverFetch: Fetch = (url, init) => new Promise((resolve, reject) => {
  const request = httpsRequest(url, { method: init.method, headers: init.headers as Record<string, string>,
    signal: init.signal ?? undefined }, (response) => {
    const status = response.statusCode ?? 500;
    const responseHeaders = new Headers();
    const retryAfter = response.headers["retry-after"];
    if (typeof retryAfter === "string") responseHeaders.set("Retry-After", retryAfter);
    if (status !== 200) {
      response.resume();
      resolve(new Response(null, {status, headers:responseHeaders}));
      return;
    }
    const data: Buffer[] = [];
    let bytes = 0;
    response.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) {
        response.destroy();
        resolve(new Response(null, {status, headers:responseHeaders}));
      } else data.push(chunk);
    });
    response.on("end", () => resolve(new Response(Buffer.concat(data).toString("utf8"), { status, headers: responseHeaders })));
    response.on("error", reject);
  });
  request.on("error", reject);
  request.end();
});

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function bounded(value: number | undefined, defaultValue: number, min: number, max: number) {
  return value === undefined || !Number.isInteger(value) ? defaultValue : Math.max(min, Math.min(max, value));
}

function retryAfter(value: string | null): number {
  if (value && /^\d{1,12}$/.test(value)) return Math.max(1, Number(value));
  const date = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : 60;
}

function statusFor(code: number): CloudStatus {
  if (code === 400 || code === 422) return "bad_request";
  if ([401, 402, 403].includes(code)) return "auth_error";
  if (code === 429) return "rate_limited";
  return code >= 500 ? "server_error" : "http_error";
}

function capSet<T>(map: Map<string,T>, key: string, value: T) {
  if (map.size >= 64) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/** Server-only lookup for explicit local place searches. All results retain independent evidence scope. */
export async function searchAccessibilityCloud(query: CloudQuery, options: CloudOptions = {}): Promise<CloudResult> {
  const started = performance.now();
  const fetchedAt = new Date().toISOString();
  const outcome = (status: CloudStatus, fields: Partial<CloudResult> = {}): CloudResult => ({
    status, attempted: false, cacheHit: false, fetchedAt, elapsedMs: performance.now() - started,
    httpStatus: null, returnedCount: null, totalCount: null, accessibilityCount: null, wheelchairCount: null,
    entrancePlaceCount: null, rejectedFeatureCount: null, missingFields: null, retryAfterSeconds: null,
    places: [], sources: [], ...fields,
  });
  const token = (options.token ?? process.env.ACCESSIBILITY_CLOUD_APP_TOKEN)?.trim();
  if (!token) return outcome("missing_token");
  const center = position(query.center);
  if (!center || query.center.length !== 2) return outcome("invalid_query");
  const radius = bounded(query.radiusMeters, 800, 10, 1500);
  const limit = bounded(query.limit, 25, 1, 50);
  const skip = bounded(query.skip, 0, 0, 250);
  const fetch = options.fetchImpl ?? serverFetch;
  let state = states.get(fetch);
  if (!state) {
    state = { cache: new Map(), cooldowns: new Map(), inFlight: new Map() };
    states.set(fetch, state);
  }
  const tokenKey = hash(token);
  const cacheKey = hash([tokenKey, center, radius, limit, skip]);
  const ttl = bounded(options.cacheTtlMs, 60000, 0, 300000);
  const cached = ttl ? state.cache.get(cacheKey) : undefined;
  if (cached && cached.expires > Date.now()) return {
    ...structuredClone(cached.result), attempted:false, cacheHit:true, elapsedMs:performance.now() - started,
  };
  const wait = state.inFlight.get(cacheKey);
  if (wait) return { ...structuredClone(await wait), attempted:false, elapsedMs:performance.now() - started };
  const blockedUntil = state.cooldowns.get(tokenKey);
  if (blockedUntil && blockedUntil > Date.now()) {
    return outcome("rate_limited", {retryAfterSeconds: Math.ceil((blockedUntil - Date.now()) / 1000)});
  }
  if (state.inFlight.size >= 2) return outcome("busy");

  const url = new URL("/place-infos.json", origin);
  const params = new URLSearchParams({
    appToken: token, latitude: String(center[1]), longitude: String(center[0]), accuracy: String(radius),
    limit: String(limit), includePlacesWithoutAccessibility: "1", includeRelated: sourceRelations,
  });
  if (skip) params.set("skip", String(skip));
  url.search = params.toString();
  const controller = new AbortController();
  const timeout = bounded(options.timeoutMs, timeoutDefault, 10, 15000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let httpStatus: number | null = null;
  const deadline = new Promise<CloudResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(outcome("timeout", {attempted:true,httpStatus}));
    }, timeout);
  });
  const fetchResult = async (): Promise<CloudResult> => {
    try {
      const response = await fetch(url, {
        method: "GET", redirect: "error", cache: "no-store",
        headers: {Accept:"application/json"}, signal: controller.signal,
      });
      httpStatus = response.status;
      if (!response.ok) return outcome(statusFor(httpStatus), { attempted:true, httpStatus,
        ...(httpStatus === 429 ? {retryAfterSeconds:retryAfter(response.headers.get("Retry-After"))} : {}),
      });
      try {
        const parsed = parsePlaces(await response.json(), limit);
        if (!parsed) return outcome("invalid_response", {attempted:true,httpStatus});
        return outcome(parsed.status, {...parsed,attempted:true,httpStatus});
      } catch {
        return outcome(controller.signal.aborted ? "timeout" : "invalid_response", {attempted:true,httpStatus});
      }
    } catch {
      return outcome(controller.signal.aborted ? "timeout" : "network_error", {attempted:true,httpStatus});
    }
  };

  const pending = Promise.race([fetchResult(),deadline]);
  state.inFlight.set(cacheKey,pending);
  try {
    const result = await pending;
    if (result.status === "rate_limited" && result.retryAfterSeconds !== null) {
      capSet(state.cooldowns, tokenKey, Date.now() + result.retryAfterSeconds * 1000);
    }
    if (ttl && (result.status === "ok" || result.status === "empty") && result.places.every(p=>p.publicDisplayAllowed)) {
      capSet(state.cache, cacheKey, {expires:Date.now()+ttl,result:structuredClone(result)});
    }
    return result;
  } finally {
    clearTimeout(timer);
    state.inFlight.delete(cacheKey);
  }
}

