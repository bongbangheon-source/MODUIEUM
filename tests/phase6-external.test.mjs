import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFixtureWalkingProvider,
  createOpenRouteServiceProvider,
  externalWalkingCandidate,
} from "../scripts/phase6_external.mjs";

const from = [126.938, 37.5597];
const to = [126.9369, 37.5611];
const route = {
  distanceM: 198,
  durationSeconds: 142,
  coordinates: [from, [126.9375, 37.5603], to],
};

const geojson = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    geometry: { type: "LineString", coordinates: route.coordinates },
    properties: { summary: { distance: route.distanceM, duration: route.durationSeconds } },
  }],
};

test("fixture candidates are external-only, explicitly unverified, and identifiable as fixtures", async () => {
  assert.deepEqual(await externalWalkingCandidate(from, to, createFixtureWalkingProvider(route)), {
    tier: 3,
    source: "external",
    provider: "fixture",
    profile: "foot-walking",
    verified: false,
    verification: "unverified",
    wheelchairAccess: "unknown",
    ...route,
  });
});

test("ORS maps a walking GeoJSON response without credentials in the URL", async () => {
  let calls = 0;
  const provider = createOpenRouteServiceProvider({
    apiKey: "fixture-token",
    fetchImpl: async (url, options) => {
      calls += 1;
      assert.equal(url, "https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson");
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "fixture-token");
      assert.deepEqual(JSON.parse(options.body).coordinates, [from, to]);
      return Response.json(geojson);
    },
  });
  const candidate = await externalWalkingCandidate(from, to, provider);
  assert.equal(candidate?.provider, "openrouteservice");
  assert.equal(candidate?.verified, false);
  assert.deepEqual(candidate?.coordinates, route.coordinates);
  assert.equal(calls, 1);
});

test("missing credentials, invalid endpoints, outages, or malformed routes yield no candidate", async () => {
  const badResponse = Response.json({
    type: "FeatureCollection",
    features: [{ geometry: { type: "LineString", coordinates: [from, [181, 38]] } }],
  });
  for (const fetchImpl of [
    async () => new Response(null, { status: 429 }),
    async () => { throw new Error("offline"); },
    async () => new Response("invalid json"),
    async () => badResponse,
  ]) {
    const provider = createOpenRouteServiceProvider({ apiKey: "fixture-token", fetchImpl });
    assert.equal(await externalWalkingCandidate(from, to, provider), undefined);
  }

  let calls = 0;
  const fetchImpl = async () => { calls += 1; return Response.json(geojson); };
  const provider = createOpenRouteServiceProvider({ apiKey: "", fetchImpl });
  assert.equal(await externalWalkingCandidate(from, to, provider), undefined);
  assert.equal(await externalWalkingCandidate([200, 37], to, provider), undefined);
  assert.equal(await externalWalkingCandidate(from, to), undefined);
  assert.equal(calls, 0);
});

test("ORS request has a timeout signal", async () => {
  const provider = createOpenRouteServiceProvider({
    apiKey: "fixture-token",
    timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(signal.aborted, true);
      throw signal.reason;
    },
  });
  assert.equal(await externalWalkingCandidate(from, to, provider), undefined);
});

