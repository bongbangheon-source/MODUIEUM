import { mkdir, readFile, writeFile } from "node:fs/promises";
import { searchAccessibilityCloud } from "../app/accessibility-cloud.ts";
import { matchPlace } from "../app/phase9-place-matching.ts";

const targetDirectory = new URL("../data/phase1/sinchon-expansion/", import.meta.url);
const baselineFile = new URL("phase8/ae_route_results.json", targetDirectory);
const outputDirectory = new URL("phase9/", targetDirectory);
const output = new URL("phase9_accessibility_cloud_results.json", outputDirectory);
const baseline = JSON.parse(await readFile(baselineFile, "utf8"));

const aliases = {
  yonsei: ["연세대학교 정문", "연세대 정문"],
  sinchon: ["신촌역 3번 출구", "신촌역 2호선 3번 출구"],
  ewha: ["이대역 1번 출구", "이대역 2호선 1번 출구"],
  sogang: ["서강대학교 정문", "서강대 정문"],
};
const categories = { yonsei:"university", sinchon:"subway_station", ewha:"subway_station", sogang:"university" };
const priorReferences = new Map();
for (const row of baseline.rows) {
  for (const target of [row.origin, row.destination]) {
    const isOsmNode = typeof target.node === "string" && target.source === `https://www.openstreetmap.org/node/${target.node}`;
    priorReferences.set(target.key, {
      source:"phase8-ae", id:target.key, name:target.name, position:target.position,
      positionRole:isOsmNode ? "entrance" : "representative",
      category:categories[target.key], aliases:aliases[target.key],
      identifiers: isOsmNode ? [{namespace:"osm-node",value:target.node}]
        : target.key === "sogang" ? [{namespace:"kakao-place",value:"10043389"}] : [],
    });
  }
}
const targets = [...priorReferences.values()];
const query = { center:[126.9409,37.5563], radiusMeters:800, limit:25 };
const results = await searchAccessibilityCloud(query, {timeoutMs:12000,cacheTtlMs:0});
const {places, ...summary} = results;
const visible = places.filter((place)=>place.publicDisplayAllowed);
const counts = { confirmed:0, candidate:0, conflicting:0, unmatched:0 };
for (const place of visible) {
  // Exact OSM identifiers require a typed reference from the named OSM mirror.
  const osm = place.sourceName === "Wheelmap OSM Mirror"
    ? /^(node|way|relation)[:/](\d+)$/.exec(place.originalId ?? "") : null;
  const match = matchPlace({
    source:"accessibility.cloud", id:place.id, name:place.name, position:place.position,
    address:place.address, category:place.category, positionRole:"representative",
    identifiers:osm ? [{namespace:`osm-${osm[1]}`,value:osm[2]}] : [],
  }, targets);
  counts[match.status]++;
}

const diagnostic = {
  schemaVersion:1,
  provider:"accessibility.cloud",
  request: {
    endpoint:"https://accessibility-cloud-v2.freetls.fastly.net/place-infos.json",
    tokenEnvironmentVariable:"ACCESSIBILITY_CLOUD_APP_TOKEN",
    accept:"application/json",
    purpose:"One explicit local diagnostic search, no extraction or pagination.",
    center:query.center, radiusMeters:query.radiusMeters, limit:query.limit,
    areaBasis:"Query center within the Phase 8 A–E landmark envelope. Radius covers the two campus gates and two metro entrances.",
    includePlacesWithoutAccessibility:true,
    related:["source","source.license"],
  },
  response: summary,
  // These top-level aliases are convenient for the offline benchmark.
  status: summary.status,
  attempted: summary.attempted,
  httpStatus: summary.httpStatus,
  returnedCount: summary.returnedCount,
  accessibilityCount: summary.accessibilityCount,
  wheelchairCount: summary.wheelchairCount,
  entrancePlaceCount: summary.entrancePlaceCount,
  sourceLicenseSummary: summary.sources,
  missingFields: summary.missingFields,
  requestsAttempted: summary.attempted ? 1 : 0,
  successfulRequests: summary.attempted && ["ok","empty"].includes(summary.status) ? 1 : 0,
  matching: {
    status:["ok","empty"].includes(summary.status) ? "measured_in_memory" : "unmeasured",
    targetScope:"Four existing Phase 8 A–E landmark references (three OSM nodes and the Kakao Sogang gate POI). No new Kakao API call.",
    targetCount:targets.length,
    comparedPlaces: visible.length,
    excludedBySourceRights:places.length - visible.length,
    outcomes:["ok","empty"].includes(summary.status) ? counts : null,
    endpointConnectorsAdmitted:0,
  },
  provenance: {
    sourceScope:"Source-level licenses are carried into in-memory records. Wheelmap OSM Mirror is an OSM derivative, so it does not independently corroborate OSM.",
    sourceTimestamps:"The server may provide an import ID without any observation or update timestamp. Such timestamps remain unknown.",
    apiDocumentation:"https://github.com/sozialhelden/accessibility-cloud/blob/main/app/docs/json-api.md",
    terms:"https://github.com/sozialhelden/accessibility-cloud/blob/main/app/docs/terms-for-signup.md",
    schema:"https://sozialhelden.github.io/a11yjson/describing-objects/0-model/",
    retention:"The official radius endpoint is for interactive search and not data export. Persisted output is diagnostics, source-license metadata, and aggregate matching; no returned place rows or raw body.",
    rawResponsePersisted:false,
    persistedPlaceCount:0,
  },
  places: [],
};
await mkdir(outputDirectory,{recursive:true});
await writeFile(output, JSON.stringify(diagnostic,null,2)+"\n", "utf8");
console.log(JSON.stringify({status:summary.status,httpStatus:summary.httpStatus,returnCount:summary.returnedCount,
  wheelchairCount:summary.wheelchairCount,entrancePlaceCount:summary.entrancePlaceCount,
  matching:diagnostic.matching,sourceCount:summary.sources.length}));

