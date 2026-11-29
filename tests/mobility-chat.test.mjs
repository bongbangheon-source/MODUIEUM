import test from "node:test";
import assert from "node:assert/strict";
import { emptyConditions, validateConditions, routeInput, compareTravel, explainRoute } from "../app/mobility-chat.ts";
import { planRoute } from "../app/routing.ts";
const points=["a","b","c"].map(id=>({id,name:id,kind:"node",position:[126,37]}));
const network={points,edges:[
 {id:"ab",from:"a",to:"b",distance:10,highway:"steps",access:"yes",tags:{},wheelchair:false,slope:10},
 {id:"ac",from:"a",to:"c",distance:12,highway:"path",access:"yes",tags:{},wheelchair:null,slope:null},
 {id:"cb",from:"c",to:"b",distance:12,highway:"path",access:"yes",tags:{},wheelchair:true,slope:3},
]};
const conditions=fields=>({...emptyConditions,...fields});
const run=(c,selected=true)=>{
 const input=routeInput(c,network.points,selected?{start:points[0],end:points[1]}:{});
 return input.ready ? planRoute(network,input.start.id,input.end.id,input.options) : input;
};
test("no stairs maps to the engine and excludes stairs",()=>{
 const c=conditions({avoidSteps:true});
 assert.deepEqual(validateConditions(c),c);
 const result=run(c);
 assert.equal(result.primary.distance,24);
 assert.equal(result.primary.constraints.steps,0);
});
test("wheelchair extraction returns an unknown candidate",()=>{
 const result=run(conditions({wheelchair:true}));
 assert.equal(result.primary.level,"candidate");
 assert.match(explainRoute(result.primary),/접근성 미확인/);
});
test("qualitative steep preference asks rather than inventing a percent",()=>{
 const result=run(conditions({avoidSteep:true}));
 assert.equal(result.ready,false);
 assert.match(result.question,/%/);
 assert.equal(run(conditions({avoidSteep:true,maxSlope:5})).primary.level,"candidate");
});
test("friend comparison preserves constraints and does not infer relief",()=>{
 const c=conditions({companionship:"accompanied",avoidSteps:true});
 assert.deepEqual(compareTravel(c).solo,compareTravel(c).accompanied);
 assert.equal(run(c).primary.distance,24);
});
test("missing or unresolvable endpoints prevent calculation",()=>{
 assert.match(run(conditions({avoidSteps:true}),false).question,/출발지와 목적지/);
 assert.equal(run(conditions({origin:"유령 출발지"})).ready,false);
 if (routeInput(conditions({}),network.points,{start:points[0],end:points[1]}).ready)
   assert.equal(run(conditions({})).primary.distance,10);
});
test("invalid output is rejected",()=>{
 assert.equal(validateConditions({...emptyConditions,maxSlope:-10}),null);
 assert.equal(validateConditions({...emptyConditions,wheelchair:"yes"}),null);
 assert.equal(validateConditions({...emptyConditions,extra:true}),null);
});
