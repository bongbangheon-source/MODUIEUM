import test from "node:test";
import assert from "node:assert/strict";
import { groupPlaces, namedNetworkPlaces } from "../app/places.ts";
const points=[{id:"1",kind:"node",position:[126.94,37.56]},{id:"2",kind:"node",position:[126.9402,37.56]},
 {id:"3",kind:"node",position:[126.9404,37.56]}];
const edge={from:"1",to:"2",highway:"footway",access:"yes",tags:{name:"백양로"}};
const place=(id,name,position)=>({id,name,position,source:"test"});
test("group by graph node, prefer named place and keep addresses",()=>{
 const result=groupPlaces([place("a","도서관",[126.94001,37.56]),{...place("b","정문",[126.94003,37.56]),address:"연세로 50"}],points,[edge]);
 assert.equal(result.length,1);assert.equal(result[0].node.id,"1");assert.equal(result[0].alternatives[0].address,"연세로 50");
});
test("distant places and unconnected nodes are not assigned",()=>{
 assert.deepEqual(groupPlaces([place("a","멀리",[127,38])],points,[edge]),[]);
 const grouped=groupPlaces([place("b","근처",[126.9404,37.56])],points,[edge]);
 assert.equal(grouped[0].node.id,"2");
});
test("named OSM paths supply a deduplicated local fallback",()=>{
 const result=namedNetworkPlaces(points,[edge,{...edge,from:"2",to:"1"}]);
 assert.equal(result.length,1);assert.equal(result[0].name,"백양로");
});
