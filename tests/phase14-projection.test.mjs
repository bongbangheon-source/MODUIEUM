import assert from "node:assert/strict";
import {test} from "node:test";
import {outdoorCandidates,outdoorLastMeter,splitProjectedEdges} from "../app/outdoor-routing.ts";
import {prepareRouting} from "../app/routing.ts";

const ids=["a","b"], point=(id,x)=>({id,position:[x,37.55],kind:"node",name:id,source:"test"});
const points=[point("a",126.93),point("b",126.931)];
const edge={id:"123:0",from:ids[0],to:ids[1],distance:88,highway:"footway",
  wheelchair:null,slope:null,access:"yes",tags:{"oneway:foot":"yes"},source:"OSM"};
const graph={points,edges:[edge]};
const map=new Map(points.map(p=>[p.id,p])),options={wheelchair:true,personalized:true};
const snap=(position,source=edge)=>outdoorCandidates(position,new Map([[source.id,source]]),map,options);
test("the same OSM edge is split once and preserves one-way plus proportional distance",()=>{
  const a=snap([126.93025,37.55])[0],b=snap([126.93075,37.55])[0];
  const split=splitProjectedEdges(graph,[a,b,a]);
  assert.equal(split.edges.length,3);
  assert.equal(split.edges.reduce((sum,segment)=>sum+segment.distance,0),88);
  assert.ok(split.edges.every(segment=>segment.parentEdgeId===edge.id&&segment.tags["oneway:foot"]==="yes"));
  const router=prepareRouting(split,options);
  assert.ok(Math.abs(router.route([a.node.id],[b.node.id]).distance-44)<.000001);
  assert.equal(router.route([b.node.id],[a.node.id]),undefined);
  assert.equal(graph.edges.length,1);
});
test("nearest point is only an unverified last metre and restricted edges cannot split",()=>{
  const position=[126.9305,37.55004],candidate=snap(position)[0];
  assert.ok(candidate.projection);
  assert.equal(outdoorLastMeter({position},candidate).status,"candidate_connection");
  assert.equal(snap(position,{...edge,highway:"steps"}).length,0);
  assert.equal(snap(position,{...edge,tags:{bridge:"yes"}}).length,0);
  assert.equal(snap(position,{...edge,tags:{footway:"crossing"}}).filter(item=>item.projection).length,0);
});