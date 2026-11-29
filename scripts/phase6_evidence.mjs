import { planRoute } from "../app/routing.ts";
import { assessWheelchair } from "../app/wheelchair.ts";

const factors = ["T", "S", "L", "A", "B"];
const baselineWeights = Object.fromEntries(factors.map(factor => [factor, 0.2]));
const pedestrianSpace = new Set(["sidewalk", "footway", "crossing", "curb_connector",
  "pedestrian", "entrance_connector", "steps", "indoor"]);
const prohibited = new Set(["no", "private", "customers", "destination", "delivery", "permit",
  "use_sidepath", "restricted", "prohibited", "conditional_review"]);
const hardBarrier = new Set(["wall", "fence", "jersey_barrier"]);

export function connectionScore(evidence, weights, veto = false) {
  const values = factors.map(factor => weights[factor]);
  const total = values.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 1e-9 || values.some(value => !Number.isFinite(value) || value < 0))
    throw new RangeError("Connection weights must be nonnegative and total one");
  const observed = factors.map(factor => evidence[factor] ?? 0);
  if (observed.some(value => !Number.isFinite(value) || value < 0 || value > 1))
    throw new RangeError("Connection evidence must be between zero and one, or unknown");
  return veto ? null : values.reduce((sum, value, index) => sum + value * observed[index], 0);
}

function hash(seed, key) {
  let value = 2166136261 ^ seed;
  for (const char of key) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function blockOf(position) {
  return position ? [Math.floor(position[0] * 88000 / 400), Math.floor(position[1] * 111000 / 400)].join(":") : null;
}

function indexIncident(edges, excluded = new Set()) {
  const incident = new Map();
  for (const edge of edges) {
    if (excluded.has(edge.id)) continue;
    for (const node of [String(edge.from), String(edge.to)]) {
      const previous = incident.get(node);
      if (previous) previous.push(edge);
      else incident.set(node, [edge]);
    }
  }
  return incident;
}

function distanceMeters(a, b) {
  const radians = Math.PI / 180;
  const latitude = (a[1] + b[1]) / 2 * radians;
  const eccentricitySquared = 1 - (1 - 1 / 298.257223563) ** 2;
  const scale = Math.sqrt(1 - eccentricitySquared * Math.sin(latitude) ** 2);
  const east = (a[0] - b[0]) * radians * (6378137 / scale) * Math.cos(latitude);
  const north = (a[1] - b[1]) * radians * (6378137 * (1 - eccentricitySquared) / scale ** 3);
  return Math.hypot(east, north);
}

const pairKey = (a,b) => a < b ? [a,b].join(":") : [b,a].join(":");

function nearbyEndpointPairs(nodes, incident) {
  const cells = new Map();
  const pairs = new Set();
  const grid = ([lon,lat]) => [Math.floor(lon * 88000 / 16), Math.floor(lat * 111000 / 16)];
  for (const [id, links] of incident) {
    const position = nodes.get(id)?.position;
    if (!position) continue;
    const adjacent = new Set(links.flatMap(edge => [String(edge.from), String(edge.to)]).filter(end => end !== id));
    if (adjacent.size !== 1) continue;
    const [x,y] = grid(position);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const other of cells.get([x+dx,y+dy].join(":")) ?? [])
          if (!adjacent.has(other) && distanceMeters(position,nodes.get(other).position) <= 15)
            pairs.add(pairKey(id,other));
    const cell = [x,y].join(":");
    if (!cells.has(cell)) cells.set(cell,[]);
    cells.get(cell).push(id);
  }
  return pairs;
}

function blockedTags(tags = {}) {
  return prohibited.has(tags.foot ?? tags.access) || tags.locked === "yes" ||
    Boolean(tags["foot:conditional"] || tags["access:conditional"]) || hardBarrier.has(tags.barrier);
}

function admitted(edge) {
  if (prohibited.has(edge.access) || blockedTags(edge.tags)) return false;
  return (edge.walkingAdmission ?? edge.walking_admission ?? edge.pedestrianAccess) === "permitted";
}

function layerEvidence(left, right) {
  const leftTags = left.map(edge => edge.tags ?? {});
  const rightTags = right.map(edge => edge.tags ?? {});
  let equal = false;
  for (const field of ["layer", "level", "bridge", "tunnel"]) {
    const values = tags => [...new Set(tags.flatMap(tag => (tag[field] ?? "").split(";").filter(Boolean)))];
    const a = values(leftTags);
    const b = values(rightTags);
    if (!a.length || !b.length) continue;
    if (!a.some(value => b.includes(value)) && ["layer", "level"].includes(field)) return 0;
    if (a.some(value => b.includes(value))) equal = true;
  }
  const grade = tags => tags.flatMap(tag => {
    if (tag.bridge && tag.bridge !== "no") return ["above"];
    if (tag.tunnel && tag.tunnel !== "no") return ["below"];
    if (tag.bridge === "no" && tag.tunnel === "no") return ["ground"];
    return [];
  });
  const a = grade(leftTags), b = grade(rightTags);
  if (a.length === leftTags.length && b.length === rightTags.length && a.length && b.length &&
    !a.some(value => b.includes(value))) return 0;
  return equal ? 1 : null;
}

function candidateEvidence(nodes, incident, first, last, verified) {
  const start = nodes.get(first);
  const end = nodes.get(last);
  const left = incident.get(first) ?? [];
  const right = incident.get(last) ?? [];
  const mappedSides = [left, right].filter(list => list.some(edge => pedestrianSpace.has(edge.type))).length;
  const endpointTags = [start?.tags ?? {}, end?.tags ?? {}];
  const level = layerEvidence(left, right);
  const blocked = endpointTags.some(blockedTags);
  return {
    veto: blocked ? "explicit_barrier_or_access" : level === 0 ? "incompatible_level" : null,
    evidence: {
      T: verified ? 1 : null,
      S: mappedSides ? mappedSides / 2 : null,
      L: level,
      A: verified ? 1 : [left, right].every(list => list.some(admitted)) ? 0.5 : null,
      B: blocked ? 0 : endpointTags.every(tags => tags.barrier === "no") ? 1 : null,
    },
  };
}

function candidateRecord(nodes, incident, feature) {
  const p = feature.properties;
  const start = String(p.node_id ?? "");
  const end = String(p.target_id ?? "");
  const verified = p.status === "verified_connection";
  const result = candidateEvidence(nodes, incident, start, end, verified);
  const position = nodes.get(start)?.position ??
    (feature.geometry?.type === "Point" ? feature.geometry.coordinates : feature.geometry?.coordinates?.[0]);
  return {id:String(feature.id), feature, block:blockOf(position),
    veto:p.status === "rejected_connection" ? p.reason ?? p.type : result.veto, evidence:result.evidence};
}

function weightGrid() {
  const weights = [baselineWeights];
  for (let a = 0; a <= 4; a++)
    for (let b = 0; b <= 4 - a; b++)
      for (let c = 0; c <= 4 - a - b; c++)
        for (let d = 0; d <= 4 - a - b - c; d++)
          weights.push({T:a/4, S:b/4, L:c/4, A:d/4, B:(4-a-b-c-d)/4});
  return weights;
}

function rank(records, weights) {
  return records.filter(row => !row.veto)
    .map(row => ({...row, score:connectionScore(row.evidence, weights)}))
    .sort((a,b) => b.score - a.score || a.id.localeCompare(b.id));
}

function rankingMetrics(records, weights) {
  const ranked = rank(records, weights);
  const eligibleMasked = ranked.filter(row => row.masked).length;
  let reciprocal = 0, top = 0, index = 0;
  while (index < ranked.length) {
    let end = index + 1;
    while (end < ranked.length && ranked[end].score === ranked[index].score) end++;
    const matched = ranked.slice(index,end).filter(row => row.masked).length;
    reciprocal += matched / ((index + 1 + end) / 2);
    top += matched * Math.max(0, Math.min(end,20) - index) / (end - index);
    index = end;
  }
  return {
    reviewPool:ranked.length,
    maskedPositives:records.filter(row => row.masked).length,
    eligibleMasked,
    meanReciprocalMidrank:eligibleMasked ? reciprocal / eligibleMasked : null,
    at20:{reviews:Math.min(20, ranked.length), expectedMaskedPositivesWithUniformTies:top,
      expectedKnownPositiveFraction:ranked.length ? top / Math.min(20, ranked.length) : null},
    knownRejects:records.filter(row => row.knownReject).length,
    knownRejectsExcluded:records.filter(row => row.knownReject && row.veto).length,
  };
}

function summarize(result) {
  const route = result.primary;
  return route ? {found:true, distance:route.distance, edgeIds:route.segments.map(edge => edge.id),
    uncertainty:route.uncertainty?.score ?? null} : {found:false, reason:result.reason};
}

export function evaluateEvidence(nodes, edges, diagnostics, config) {
  const seed = config.seed;
  const limit = config.simulationLimit ?? 8;
  if (!Number.isSafeInteger(seed) || !Number.isInteger(limit) || limit < 0)
    throw new RangeError("Invalid evidence experiment seed or simulation limit");
  const incident = indexIncident(edges);
  const sampling = edges.filter(admitted).sort((a,b) => hash(seed, a.id) - hash(seed, b.id) || a.id.localeCompare(b.id));
  const population = sampling.filter(edge => edge.distance <= 15 &&
    incident.get(String(edge.from))?.length === 2 && incident.get(String(edge.to))?.length === 2);
  const sampleSize = Math.min(population.length, Math.max(1, Math.round(edges.length * 0.01)));
  const masks = population.slice(0, sampleSize);
  const withoutMasks = indexIncident(edges, new Set(masks.map(edge => edge.id)));
  const recoveredPairs = nearbyEndpointPairs(nodes, withoutMasks);
  const simulated = masks.map(edge => {
    const from = String(edge.from), to = String(edge.to);
    const rediscovered = recoveredPairs.has(pairKey(from,to));
    const {evidence,veto} = candidateEvidence(nodes, withoutMasks, from, to, false);
    return {id:"mask:" + edge.id, masked:true, rediscovered, block:blockOf(nodes.get(from)?.position),
      evidence, veto:rediscovered ? veto : "not_detected_by_nearby_endpoints"};
  });
  const actual = diagnostics.map(feature => candidateRecord(nodes, incident, feature));
  const records = actual.filter(row => row.block && row.feature.properties.status !== "verified_connection")
    .map(row => ({...row, knownReject:row.feature.properties.status === "rejected_connection"})).concat(simulated);
  const blocks = [...new Set(records.map(row => row.block))].filter(Boolean)
    .sort((a,b) => hash(seed,a) - hash(seed,b) || a.localeCompare(b));
  const trainEnd = Math.ceil(blocks.length * 0.70);
  const validationEnd = trainEnd + Math.round(blocks.length * 0.15);
  const split = Object.fromEntries(blocks.map((id,index) =>
    [id,index < trainEnd ? "train" : index < validationEnd ? "validation" : "test"]));
  const subset = name => records.filter(row => split[row.block] === name);
  const training = subset("train");
  const validation = subset("validation");
  const evaluations = weightGrid().map(weights => ({weights, train:rankingMetrics(training, weights)}));
  evaluations.sort((a,b) => (b.train.meanReciprocalMidrank ?? 0) - (a.train.meanReciprocalMidrank ?? 0));
  const proposedWeights = evaluations[0].weights;
  const proposedValidation = rankingMetrics(validation, proposedWeights);
  const baselineValidation = rankingMetrics(validation, baselineWeights);
  // This policy only selects priorities for a review queue. Masked cases are proxy labels.
  const minImprovement = config.qMinReciprocalRankImprovement ?? 0.01;
  const proposalImproves = proposedValidation.meanReciprocalMidrank !== null &&
    baselineValidation.meanReciprocalMidrank !== null &&
    proposedValidation.meanReciprocalMidrank - baselineValidation.meanReciprocalMidrank >= minImprovement &&
    proposedValidation.knownRejectsExcluded >= baselineValidation.knownRejectsExcluded;
  const selectedWeights = proposalImproves ? proposedWeights : baselineWeights;
  const rankedCandidates = rank(actual.filter(row => row.feature.properties.status === "candidate_connection"), selectedWeights)
    .map((row,index) => ({...row.feature, properties:{...row.feature.properties,
      phase6Status:"candidate_connection", phase6Rank:index + 1, q:row.score, qEvidence:row.evidence,
      qUnknown:factors.filter(factor => row.evidence[factor] === null)}}));

  const points = [...nodes].map(([id,node]) => ({...node, id, kind:"node", tags:node.tags ?? {}}));
  const normalized = edges.map(edge => {
    const from = String(edge.from), to = String(edge.to);
    const blocked = !admitted(edge) || [from,to].some(id => blockedTags(nodes.get(id)?.tags ?? {}));
    return {...edge, from, to, access:blocked ? "prohibited" : edge.access, tags:edge.tags ?? {},
      wheelchair:edge.wheelchair === "yes" ? true : edge.wheelchair === "no" ? false : edge.wheelchair};
  });
  const byId = new Map(normalized.map(edge => [edge.id, edge]));
  const graph = {points, edges:normalized};
  const trial = (edge, altered, options) => ({
    before:summarize(planRoute(graph, String(edge.from), String(edge.to), options)),
    after:summarize(planRoute({points, edges:normalized.map(item => item.id === edge.id ? altered : item).filter(Boolean)},
      String(edge.from), String(edge.to), options)),
  });
  const separated = [];
  for (const edge of population.slice(0,limit * 2)) {
    const result = trial(edge, null, {});
    if (result.before.found && ["disconnected","isolated"].includes(result.after.reason))
      separated.push({maskedEdgeId:edge.id, ...result});
    if (separated.length >= limit) break;
  }
  const masking = [];
  for (const edge of sampling) {
    if (masking.length >= limit) break;
    const original = byId.get(edge.id);
    const tags = {...original.tags};
    const nodeTags = [nodes.get(original.from)?.tags ?? {},nodes.get(original.to)?.tags ?? {}];
    const before = assessWheelchair(original,nodeTags);
    if (before.state === "verified_inaccessible") continue;
    const removed = ["surface", "smoothness", "width"].filter(key => tags[key] != null);
    for (const key of removed) delete tags[key];
    if (tags.wheelchair === "yes") delete tags.wheelchair;
    const masked = {...original,tags,wheelchair:original.wheelchair === true ? null : original.wheelchair};
    const after = assessWheelchair(masked,nodeTags);
    if (before.score === after.score) continue;
    masking.push({edgeId:edge.id,beforeState:before.state,afterState:after.state,beforeScore:before.score,
      afterScore:after.score,...trial(original, masked, {wheelchair:true,wheelchairMode:"balanced"})});
  }
  const restricted = sampling.filter(edge => edge.highway !== "steps").slice(0, limit).map(edge => {
    const result = trial(edge, {...byId.get(edge.id),access:"prohibited"}, {allowSteps:false});
    return {blockedEdgeId:edge.id,...result, violation:result.after.edgeIds?.includes(edge.id) ?? false};
  });
  return {
    q:{
      seed, selectedWeights, proposedWeights, evaluations:evaluations.length, trainingRanking:evaluations,
      validation:{baseline:baselineValidation, proposed:proposedValidation, minImprovement, proposalImproves},
      holdout:rankingMetrics(subset("test"), selectedWeights),
      spatialBlocks:split,
      byBlock:Object.fromEntries(blocks.map(block => [block,rankingMetrics(records.filter(row => row.block === block), selectedWeights)])),
      hardVetoCount:actual.filter(row => row.veto).length, automaticallyApproved:0,
      proof:"Ranking is measured on reconstructed connections mixed with unlabeled real gaps. Genuine missing-link accuracy is unavailable.",
    },
    rankedCandidates,
    simulations:{
      A:{existingEdges:edges.length, eligibleSamplePopulation:population.length, maskedCount:masks.length,
        detectedCandidatePairs:recoveredPairs.size,
        rediscovered:simulated.filter(row => row.rediscovered).length,
        maskedEdges:simulated.map(({id,rediscovered,veto}) => ({id,rediscovered,veto}))},
      B:{tested:Math.min(population.length, limit * 2), separated},
      D:{trials:masking},
      E:{trials:restricted, violations:restricted.filter(row => row.violation).length},
    },
  };
}
