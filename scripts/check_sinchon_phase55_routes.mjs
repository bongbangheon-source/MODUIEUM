import assert from "node:assert/strict";
import fs from "node:fs";
import {planRoute} from "../app/routing.ts";
import {assessWheelchair, uncertaintySummary, wheelchairModes} from "../app/wheelchair.ts";

const base = new URL("../data/phase1/sinchon-expansion/", import.meta.url);
const read = file => JSON.parse(fs.readFileSync(new URL(file, base), "utf8"));
const previous = read("phase5/phase5_route_validation.json");
const candidate = read("phase5_5/network_validation.json");
const nodeLayer = read("phase5_5/pedestrian_nodes.geojson");
const edgeLayer = read("phase5_5/pedestrian_edges.geojson");
const points = nodeLayer.features.map(({id,geometry,properties}) => ({
  id, position:geometry.coordinates, kind:"node", tags:properties.tags,
  source:properties.source, status:properties.verificationStatus,
}));
const byNode = new Map(points.map(point => [point.id, point]));
const edges = edgeLayer.features.map(({id,geometry,properties:p}) => {
  const from = String(p.from_node_id), to = String(p.to_node_id);
  assert.equal(p.pedestrianAccess, "permitted");
  assert.deepEqual(geometry.coordinates, [byNode.get(from).position, byNode.get(to).position]);
  return {id,from,to,distance:p.distance_m,highway:p.highway,
    wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,
    slope:p.slope==="unknown"?null:p.slope,access:p.pedestrian_access,tags:p.osm_tags,
    source:p.source,status:p.verification_status,snapshotAt:edgeLayer.snapshot_at};
});
const byEdge = new Map(edges.map(edge => [edge.id,edge]));
assert.equal(byNode.size, points.length);
assert.equal(byEdge.size, edges.length);
const graph = {points,edges};
const modes = {normal:{},avoid_steps:{allowSteps:false},
  ...Object.fromEntries(Object.keys(wheelchairModes).map(mode=>[mode,{wheelchair:true,wheelchairMode:mode}]))};

function run(from,to,mode) {
  const result = planRoute(graph,from??"unmapped:from",to??"unmapped:to",modes[mode]);
  const route = result.primary;
  if (!route) return {success:false,failureReason:result.reason,distance:null,nodes:null,edges:null,
    steps:null,unknownDistance:null,unknownRatio:null,score:null,edgeIds:[]};
  const parts = route.segments.map(s=>{
    const edge = byEdge.get(s.id);
    return {distance:s.distance,evidence:s.evidence??assessWheelchair(edge,[byNode.get(s.from).tags,byNode.get(s.to).tags])};
  });
  const uncertainty = route.uncertainty??uncertaintySummary(parts);
  if (mode!=="normal") assert.equal(route.constraints.steps,0);
  if (modes[mode].wheelchair) assert.equal(uncertainty.blocked,false);
  if (mode==="verified") assert.equal(uncertainty.unknownDistance,0);
  return {success:true,failureReason:null,distance:route.distance,nodes:route.nodes.length,
    edges:route.segments.length,steps:route.constraints.steps,unknownDistance:uncertainty.unknownDistance,
    unknownRatio:uncertainty.unknownRatio,score:uncertainty.score,edgeIds:route.segments.map(s=>s.id)};
}
function compare(current,prior) {
  const old = prior.edgeIds??[];
  const oldIds = new Set(old), newIds = new Set(current.edgeIds);
  const missing = old.filter(id=>!byEdge.has(id));
  const changed = (prior.distance??null)!==current.distance ||
    (prior.reason??null)!==current.failureReason ||
    JSON.stringify(old)!==JSON.stringify(current.edgeIds);
  return {success:prior.success,distance:prior.distance??null,failureReason:prior.reason??null,
    graphRemovedEdgeIds:missing,priorOnlyEdgeIds:old.filter(id=>!newIds.has(id)),
    candidateOnlyEdgeIds:current.edgeIds.filter(id=>!oldIds.has(id)),
    unknownDistanceDelta:prior.success&&current.success ? current.unknownDistance-prior.unknownDistance : null,
    scoreDelta:prior.success&&current.success ? current.score-prior.score : null,
    reason:missing.length?"phase5_edges_excluded_by_admission":changed?"candidate_evidence_or_route_changed":"same_route_or_failure"};
}
const pairs = [["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
  ["D","yonsei","sogang"],["E","yonsei","ewha"]];
const tested = pairs.flatMap(([id,from,to])=>Object.keys(modes).map(mode=>{
  const result = run(candidate.landmarks[from].node,candidate.landmarks[to].node,mode);
  const old = previous.tested.find(row=>row.id===id&&row.mode===mode);
  return {id,from,to,mode,...result,phase5:compare(result,old)};
}));
const regression = {campus:run("4421562840","4421552537","normal"),sinchon:tested[0]};
for (const [id,distance] of [["campus",18.666677],["sinchon",557.288961]]) {
  assert.equal(regression[id].distance,distance);
  assert.deepEqual(regression[id].edgeIds,previous.regression[id].edgeIds);
}
assert.equal(tested.length,30);
assert(tested.filter(row=>!["A"].includes(row.id)).every(row=>row.failureReason==="endpoint"));
const data = {snapshot:edgeLayer.snapshot_at,tested,regression,
  note:"Unknown distances use the existing uncalibrated OSM-tag heuristic. Unmapped official destinations stay unmapped."};
fs.writeFileSync(new URL("phase5_5/route_validation.json",base),JSON.stringify(data,null,2)+"\n");
console.log(tested.map(row=>[row.id,row.mode,row.distance??row.failureReason,row.edges,row.steps,
  row.unknownDistance,row.unknownRatio,row.score].join("\t")).join("\n"));
