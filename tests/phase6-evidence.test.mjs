import assert from "node:assert/strict";
import test from "node:test";
import { connectionScore, evaluateEvidence } from "../scripts/phase6_evidence.mjs";

test("Q requires normalized nonnegative weights and a veto overrides every weight", () => {
  const weights = {T:0.2, S:0.2, L:0.2, A:0.2, B:0.2};
  assert.equal(connectionScore({T:1, S:1, L:null, A:1, B:null}, weights), 0.6000000000000001);
  assert.equal(connectionScore({T:1, S:1, L:1, A:1, B:1}, weights, true), null);
  assert.throws(() => connectionScore({T:1}, {...weights, B:-1}), RangeError);
  assert.throws(() => connectionScore({T:2}, weights), RangeError);
});

test("evidence review leaves topology intact, vetoes explicit rejection and reproduces ranks", () => {
  const nodes = new Map([
    ["1",{id:"1", position:[126,37], component:1, type:"junction", tags:{}}],
    ["2",{id:"2", position:[126,37.00001], component:1, type:"junction", tags:{}}],
    ["3",{id:"3", position:[126,37.00002], component:2, type:"junction", tags:{}}],
  ]);
  const edges = [{id:"1:0", from:"1", to:"2", distance:2, highway:"footway",
    tags:{highway:"footway"}, way:"1", type:"sidewalk", access:"yes",
    walkingAdmission:"permitted", wheelchair:null}];
  const feature = (id, type, status, node, target) => ({id, type:"Feature", geometry:null,
    properties:{type, status, node_id:node, target_id:target}});
  const diagnostics = [
    feature("A:2:3", "A", "candidate_connection", 2, 3),
    feature("E:1", "E", "rejected_connection", 1, 3),
  ];
  const snapshot = JSON.stringify([Array.from(nodes),edges,diagnostics]);
  const config = {seed:42, simulationLimit:1};
  const actual = evaluateEvidence(nodes, edges, diagnostics, config);
  assert.equal(actual.rankedCandidates.length, 1);
  assert.equal(actual.rankedCandidates[0].properties.phase6Status, "candidate_connection");
  assert.equal(actual.q.hardVetoCount, 1);
  assert.equal(actual.q.automaticallyApproved, 0);
  assert.deepEqual(actual, evaluateEvidence(nodes, edges, diagnostics, config));
  assert.equal(JSON.stringify([Array.from(nodes),edges,diagnostics]), snapshot);
});
