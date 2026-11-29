import test from "node:test";
import assert from "node:assert/strict";
import { planRoute } from "../app/routing.ts";
const point = id => ({id, kind:"node", position:[126,37]});
const edge = (from,to,distance,fields={}) => ({ id:from+to,from,to,distance,highway:"footway",wheelchair:true,slope:4,access:"yes",tags:{},status:"verified",...fields });
const graph = (edges, extra=[]) => ({points:[...new Set(edges.flatMap(e=>[e.from,e.to]))].map(point).concat(extra),edges});
const plan = (edges,start,end,options={},extra=[]) => planRoute(graph(edges,extra),start,end,options);
const network=[edge("a","b",5,{highway:"steps"}),edge("b","c",10),edge("a","c",26)];
test("shortest and alternative",()=>{
 const result=plan(network,"a","c"); assert.equal(result.primary.distance,15); assert.equal(result.alternative.distance,26);
});
test("avoid steps and detect destination reachable only by stairs",()=>{
 assert.equal(plan(network,"a","c",{allowSteps:false}).primary.distance,26);
 assert.equal(plan([network[0]],"a","b",{allowSteps:false}).reason,"steps");
});
test("isolated node and separate components",()=>{
 assert.equal(plan(network,"a","d",{},[point("d")]).reason,"isolated");
 assert.equal(plan([...network,edge("d","e",10)],"a","d").reason,"disconnected");
});
test("unknown wheelchair is candidate, explicit no excluded",()=>{
 const result=plan([edge("a","b",20,{wheelchair:null})],"a","b",{wheelchair:true});
 assert.equal(result.primary.level,"candidate");assert.equal(result.primary.constraints.unknownWheelchair,1);
 assert.equal(plan([edge("a","b",20,{wheelchair:false})],"a","b",{wheelchair:true}).reason,"wheelchair");
});
test("prioritize known accessibility, retain unknown as alternate",()=>{
 const result=plan([edge("a","b",5,{wheelchair:null}),edge("a","c",10),edge("c","b",10)],"a","b",{wheelchair:true});
 assert.equal(result.primary.distance,20);assert.equal(result.alternative.level,"candidate");
});
test("directional pedestrian edge, general road direction, and explicit override",()=>{
 for(const [tag,allowed] of [["yes",["a","b"]],["-1",["b","a"]]]){
   const edges=[edge("a","b",5,{tags:{"oneway:foot":tag,oneway:"yes"}})];
   assert.equal(plan(edges,...allowed).primary.distance,5);
   assert.equal(plan(edges,...allowed.slice().reverse()).reason,"direction");
 }
 assert.equal(plan([edge("a","b",5,{highway:"service",tags:{oneway:"yes"}})],"b","a").primary.distance,5);
});
test("slope cap, distance cap and unknown slope",()=>{
 assert.equal(plan([edge("a","b",20)],"a","b",{maxSlope:3}).reason,"slope");
 assert.equal(plan([edge("a","b",20)],"a","b",{maxDistance:19}).reason,"distance");
 assert.equal(plan([edge("a","b",20,{slope:null})],"a","b",{maxSlope:5}).primary.level,"candidate");
});
test("prohibited access and building without a graph connection",()=>{
 assert.equal(plan([edge("a","b",5,{access:"restricted"})],"a","b").reason,"access");
 assert.equal(plan(network,"a","building:1",{},[{...point("building:1"),kind:"building"}]).reason,"endpoint");
});
test("verified level, estimate, and identical endpoints",()=>{
 const result=plan([edge("a","b",12,{status:"unverified"})],"a","b");
 assert.equal(result.primary.verification.unverified,1);assert.equal(result.primary.seconds,10);
 assert.equal(plan(network,"a","a").reason,"same");
});
