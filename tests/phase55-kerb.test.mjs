import test from "node:test";
import assert from "node:assert/strict";
import { assessWheelchair } from "../app/wheelchair.ts";
import { planRoute } from "../app/routing.ts";

test("explicit high kerb blocks wheelchair, unmeasured raised kerb stays unknown", () => {
  const edge = {id:"way:0",from:"a",to:"b",distance:10,wheelchair:true,highway:"footway",
    access:"yes",slope:null,tags:{},source:"OSM"};
  assert.equal(assessWheelchair(edge,[{kerb:"raised","kerb:height":"8 cm"}]).state,"verified_inaccessible");
  assert.equal(assessWheelchair(edge,[{kerb:"raised"}]).state,"unknown");
  assert.equal(assessWheelchair(edge,[{kerb:"lowered","kerb:height":"0.02"}]).state,"verified_accessible");
  const graph = {edges:[edge],points:[
    {id:"a",kind:"node",position:[126,37]},
    {id:"b",kind:"node",position:[126,37.0001],tags:{kerb:"raised","kerb:height":"0.08 m"}},
  ]};
  assert.equal(planRoute(graph,"a","b").primary.distance,10);
  assert.equal(planRoute(graph,"a","b",{wheelchair:true,wheelchairMode:"balanced"}).reason,"wheelchair");
});
