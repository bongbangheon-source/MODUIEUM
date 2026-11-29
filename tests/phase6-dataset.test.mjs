import test from "node:test";
import assert from "node:assert/strict";
import { makeDataset } from "../scripts/phase6_dataset.mjs";

function fixture() {
  const nodes = new Map(), edges = [];
  for (let block = 0; block < 20; block++) {
    const x = (block % 5) * 600;
    const y = Math.floor(block / 5) * 600;
    for (let i = 0; i < 8; i++) {
      const id = `${block}:${i}`;
      nodes.set(id, {id, position:[126.93 + (x+40+60*i)/88200,37.55 + (y+65+30*i)/111000],
        component:block, type:"junction", tags:{}});
      if (i) edges.push({id, from:`${block}:${i-1}`, to:id, way:`w:${block}`, type:"footway", tags:{}});
    }
  }
  return {nodes, edges};
}

test("OD samples are deterministic, unique, and spatially isolated by split", () => {
  const {nodes,edges} = fixture();
  const first = makeDataset(nodes,edges,123,6);
  const repeat = makeDataset(nodes,edges,456,6);
  assert.deepEqual(makeDataset(new Map([...nodes].reverse()),[...edges].reverse(),123,6),first);
  assert.deepEqual(first.blocks,repeat.blocks);
  assert.notDeepEqual(first.rows,repeat.rows);
  assert.equal(first.rows.length,120);
  assert.equal(new Set(first.rows.map(r=>[r.from,r.to].sort().join("|"))).size,120);
  assert.equal(first.splitCounts.train,84);
  assert.equal(first.splitCounts.validation,18);
  assert.equal(first.splitCounts.test,18);
  for (const [first,second] of [["train","validation"],["validation","test"],["train","test"]]) {
    const endpoints = new Set(repeat.rows.filter(r=>r.split===first).flatMap(r=>[r.from,r.to]));
    assert(!repeat.rows.some(r=>r.split===second&&[r.from,r.to].some(n=>endpoints.has(n))));
  }
});

test("a nearby connected node is not inferred to be an equivalent entrance", () => {
  const {nodes,edges} = fixture();
  for (const node of nodes.values()) node.tags = {entrance:"yes",name:"Unnamed building"};
  const set = makeDataset(nodes,edges,123,6);
  assert.equal(set.multiEntranceRows,0);
  assert(set.rows.every(r=>!r.fromEntrances&&!r.toEntrances));
});

test("endpoints incident to a way spanning the holdout boundary are filtered", () => {
  const {nodes,edges} = fixture();
  const {blocks} = makeDataset(nodes,edges,123,6);
  for (const split of ["train","test"]) {
    const [x,y] = blocks.find(block=>block.split===split).grid;
    edges.find(edge=>edge.id===`${x+5*y}:1`).way = "shared-boundary-way";
  }
  const dataset = makeDataset(nodes,edges,123,6);
  assert.equal(dataset.excludedBoundaryEndpoints,4);
  assert.equal(dataset.incidentWayOverlap["train:test"],0);
  assert.equal(dataset.rows.length,120);
});
