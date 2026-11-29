import assert from "node:assert/strict";
import { test } from "node:test";
import { requestExternal } from "../app/external-providers.ts";

const origin = [126.938, 37.559];
const destination = [126.939, 37.56];
const coords = [origin, destination];
const options = { orsApiKey: "fixture-secret", valhallaBaseUrl: "https://valhalla.example", cacheTtlMs: 0, retries: 0 };
const feature = {
  type: "Feature",
  geometry: {type: "LineString", coordinates: coords},
  properties: {summary: {distance: 140, duration: 130}, extras: {
    waytypes: {values: [[0, 1, 8]]},
    surface: {values: [[0, 1, 3]]},
    steepness: {values: [[0, 1, 3]]},
    osmId: {values: [[0, 1, 12345]]},
    roadaccessrestrictions: {values: [[0, 1, 16]]},
  }},
};

const orsResponse = () => Response.json({
  type:"FeatureCollection", features:[feature],
  metadata:{engine:{graph_date:"2026-11-01T00:00:00Z"}, timestamp:Date.parse("2026-11-02T00:00:00Z")},
});

test("ORS profile, routing options, evidence and coordinate order", async () => {
  for (const profile of ["walk", "wheelchair"]) {
    let sent;
    const result = await requestExternal("ors", profile, origin, destination, {
      ...options, alternatives: 2, fetchImpl: async (url, init) => {
        sent = {url: String(url), init};
        return orsResponse();
      },
    });
    assert.equal(sent.url, `https://api.heigit.org/openrouteservice/v2/directions/${profile === "walk" ? "foot-walking" : "wheelchair"}/geojson`);
    assert.equal(sent.init.headers.Authorization, "fixture-secret");
    const body = JSON.parse(sent.init.body);
    assert.deepEqual(body.coordinates, coords);
    assert.equal(body.alternative_routes.target_count, 2);
    assert.equal(body.extra_info.includes("osmid"), profile === "wheelchair");
    assert.equal(body.extra_info.includes("roadaccessrestrictions"), profile === "wheelchair");
    assert.equal(result.status, "ok");
    assert.equal(result.attempted, true);
    const route = result.routes[0];
    assert.deepEqual(route.geometry, coords);
    assert.equal(route.distanceMeters, 140);
    assert.equal(route.providerGraphVersion, "2026-11-01T00:00:00Z");
    assert.equal(route.sourceTimestamp, "2026-11-02T00:00:00.000Z");
    assert.equal(route.wheelchairStatus, profile === "wheelchair" ? "provider_candidate" : "unknown");
    assert.equal(route.segmentEvidence.find((span) => span.steps !== null)?.steps, true);
    assert.equal(route.segmentEvidence.find((span) => span.surface !== null)?.surface, "asphalt");
    assert.equal(route.segmentEvidence.find((span) => span.incline !== null)?.incline, "7% to <10%");
    assert.equal(route.segmentEvidence.find((span) => span.osmWayId !== null)?.osmWayId, "12345");
    assert.equal(route.segmentEvidence.find((span) => span.access !== null)?.access, "private");
    assert.equal(route.segmentEvidence[0].kerb, null);
  }
});

test("Valhalla normalizes OSRM GeoJSON, requests wheelchair as a costing preference", async () => {
  let sent;
  const result = await requestExternal("valhalla", "wheelchair", origin, destination, {
    ...options, valhallaClientId: "moduieum-test", fetchImpl: async (url, init) => {
      sent = {url: String(url), init};
      return Response.json({code:"Ok", routes:[{geometry: feature.geometry, distance: 140, duration: 121}]});
    },
  });
  assert.equal(sent.url, "https://valhalla.example/route");
  assert.equal(sent.init.headers["X-Client-Id"], "moduieum-test");
  const body = JSON.parse(sent.init.body);
  assert.equal(body.costing, "pedestrian");
  assert.equal(body.costing_options.pedestrian.type, "wheelchair");
  assert.equal(body.shape_format, "geojson");
  assert.deepEqual(body.locations[0], {lat: origin[1], lon: origin[0]});
  assert.equal(result.routes[0].wheelchairStatus, "provider_preference");
  assert.deepEqual(result.routes[0].geometry, coords);
  assert.equal(result.routes[0].distanceMeters, 140);
  assert.deepEqual(result.routes[0].segmentEvidence, []);
});

test("typed failures distinguish configuration, auth, throttling, no route and invalid response", async () => {
  async function call(fetchImpl, extra = {}) {
    return requestExternal("ors", "walk", origin, destination, {...options, fetchImpl, ...extra});
  }
  assert.equal((await call(() => assert.fail(), {orsApiKey: ""})).attempted, false);
  assert.equal((await call(async () => new Response("", {status:401}))).status, "auth_error");
  let calls = 0;
  assert.equal((await call(async () => {calls++; return new Response("", {status:429});}, {retries:1})).status, "rate_limited");
  assert.equal(calls, 1);
  assert.equal((await call(async () => Response.json({error:{code:2009}}, {status:404}))).status, "no_route");
  assert.equal((await call(async () => new Response("not JSON"))).status, "invalid_response");
  assert.equal((await call(async () => {throw new Error("offline");})).status, "network_error");
  assert.equal((await call(async () => new Promise(() => {}), {timeoutMs:20})).status, "timeout");
});

test("cache reports hits without re-attempting and concurrency bound rejects excess work", async () => {
  let release;
  let calls = 0;
  const fetchImpl = () => {
    calls++;
    if (calls > 1) return Promise.resolve(orsResponse());
    return new Promise((resolve) => {release = () => resolve(orsResponse());});
  };
  const config = {...options, cacheTtlMs: 1000, maxConcurrent: 1, fetchImpl};
  const first = requestExternal("ors", "walk", origin, destination, config);
  await Promise.resolve();
  const busy = await requestExternal("ors", "walk", destination, origin, config);
  assert.equal(busy.status, "busy");
  assert.equal(busy.attempted, false);
  release();
  assert.equal((await first).status, "ok");
  const cached = await requestExternal("ors", "walk", origin, destination, config);
  assert.equal(cached.cacheHit, true);
  assert.equal(cached.attempted, false);
  const otherKey = await requestExternal("ors", "walk", origin, destination, {...config, orsApiKey:"other-test-key"});
  assert.equal(otherKey.cacheHit, undefined);
  assert.equal(calls, 2);
});

test("public demo requires an identifier and throttles requests without retries", async () => {
  let calls = 0;
  const config = {
    ...options, valhallaBaseUrl:"https://valhalla1.openstreetmap.de",
    retries: 1, fetchImpl: async () => {calls++; return new Response("", {status:503});},
  };
  assert.equal((await requestExternal("valhalla", "walk", origin, destination, {
    ...config, valhallaClientId:"",
  })).status, "unconfigured");
  const identified = {...config, valhallaClientId:"moduieum-test"};
  assert.equal((await requestExternal("valhalla", "walk", origin, destination, identified)).status, "http_error");
  assert.equal((await requestExternal("valhalla", "wheelchair", origin, destination, identified)).status, "busy");
  assert.equal(calls, 1);
});

