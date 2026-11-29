const walkingEndpoint = "https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson";

function isPosition(position) {
  return Array.isArray(position) && position.length === 2
    && Number.isFinite(position[0]) && Math.abs(position[0]) <= 180
    && Number.isFinite(position[1]) && Math.abs(position[1]) <= 90;
}

/**
 * Providers receive two WGS84 [longitude, latitude] positions and return a raw
 * candidate or undefined. External results remain separate from local graph routes.
 */
export async function externalWalkingCandidate(from, to, provider) {
  if (!isPosition(from) || !isPosition(to) || typeof provider !== "function") return undefined;

  let candidate;
  try {
    candidate = await provider(from, to);
  } catch {
    return undefined;
  }
  if (!candidate) return undefined;

  const { provider: providerName, distanceM, durationSeconds, coordinates } = candidate;
  if (typeof providerName !== "string" || providerName.trim() === ""
    || !Number.isFinite(distanceM) || distanceM <= 0
    || !Number.isFinite(durationSeconds) || durationSeconds < 0
    || !Array.isArray(coordinates) || coordinates.length < 2 || !coordinates.every(isPosition)) {
    return undefined;
  }

  return {
    tier: 3,
    source: "external",
    provider: providerName,
    profile: "foot-walking",
    verified: false,
    verification: "unverified",
    wheelchairAccess: "unknown",
    distanceM,
    durationSeconds,
    coordinates,
  };
}

export function createFixtureWalkingProvider(candidate) {
  return async () => ({ ...candidate, provider: "fixture" });
}

export function createOpenRouteServiceProvider({
  apiKey = process.env.OPENROUTESERVICE_API_KEY ?? process.env.ORS_API_KEY,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
} = {}) {
  const key = apiKey?.trim();

  return async (from, to) => {
    if (!key || !isPosition(from) || !isPosition(to)) return undefined;
    try {
      const response = await fetchImpl(walkingEndpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/geo+json",
          Authorization: key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ coordinates: [from, to], units: "m", elevation: false }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return undefined;
      const body = await response.json();
      if (body?.type !== "FeatureCollection" || !Array.isArray(body.features)) return undefined;
      const route = body.features[0];
      if (route?.type !== "Feature" || route.geometry?.type !== "LineString") return undefined;

      return {
        provider: "openrouteservice",
        distanceM: route.properties?.summary?.distance,
        durationSeconds: route.properties?.summary?.duration,
        coordinates: route.geometry.coordinates,
      };
    } catch {
      return undefined;
    }
  };
}
