import test from "node:test";
import assert from "node:assert/strict";
import { assessWheelchair, uncertaintySummary, wheelchairCost } from "../app/wheelchair.ts";
import { compareWheelchairRoutes, planRoute } from "../app/routing.ts";
import { emptyConditions, routeInput, validateConditions } from "../app/mobility-chat.ts";
const e=(id,from,to,distance,wheelchair=null,tags={})=>({id,from,to,distance,wheelchair,tags,highway:"footway",access:"yes",slope:2,source:"OSM"});
const p=id=>({id,position:[126,37],kind:"node"});
const graph=(edges,points=["a","b","c"])=>({edges,points:points.map(p)});
test("explicit values, stairs, barriers, node limits and elevator uncertainty",()=>{
 const edge=e("x","a","b",10,true);
 assert.equal(assessWheelchair(edge).state,"verified_accessible");
 for(const patch of [{wheelchair:false},{highway:"steps"},{tags:{barrier:"stile"}},{tags:{foot:"no"}}])
  assert.equal(assessWheelchair({...edge,...patch}).state,"verified_inaccessible");
 assert.equal(assessWheelchair(edge,[{access:"private"}]).state,"verified_inaccessible");
 assert.equal(assessWheelchair({...edge,highway:"elevator"}).state,"unknown");
 assert.equal(assessWheelchair({...edge,slope:"95°"},[],true).state,"unknown");
 assert.equal(assessWheelchair({...edge,wheelchair:null,status:"verified"}).state,"unknown");
});
test("four modes choose by policy and deduplicate identical paths",()=>{
 const g=graph([e("ab","a","b",40),e("ac","a","c",55,true),e("cb","c","b",55,true)]);
 const out=compareWheelchairRoutes(g,"a","b");
 assert.equal(out.results.verified.primary.distance,110);
 assert.equal(out.results.uncertainty_minimized.primary.distance,110);
 assert.equal(out.results.distance_first.primary.distance,40);
 assert.equal(out.results.balanced.primary.distance,40);
 assert.equal(out.groups.length,2);
 assert.equal(planRoute(graph([e("ab","a","b",40)]),"a","b",{wheelchair:true,wheelchairMode:"verified"}).reason,"unverified");
});
test("hard limits and graph separation",()=>{
 const g=graph([e("ab","a","b",40),e("ac","a","c",55,true),e("cb","c","b",55,true)]);
 const result=planRoute(g,"a","b",{wheelchair:true,wheelchairMode:"uncertainty_minimized",maxDistance:95});
 assert.equal(result.primary.distance,40);
 assert.equal(planRoute(graph([e("ab","a","b",40,false)]),"a","b",{wheelchair:true,wheelchairMode:"distance_first"}).reason,"wheelchair");
 assert.equal(planRoute(graph([e("ab","a","b",40),e("cd","c","d",4)],["a","b","c","d"]),"a","d",{wheelchair:true,wheelchairMode:"balanced"}).reason,"disconnected");
});
test("a distance budget retains a costlier but shorter prefix at a shared node",()=>{
 const g=graph([e("ab","a","b",20),e("ac","a","c",30,true),e("cb","c","b",30,true),e("bd","b","d",20,true)],["a","b","c","d"]);
 assert.equal(planRoute(g,"a","d",{wheelchair:true,wheelchairMode:"uncertainty_minimized",maxDistance:50}).primary.distance,40);
});
test("chat preference reaches routing and old structured payloads still validate",()=>{
 const {wheelchairMode,allowDetour,...legacy}=emptyConditions;
 assert.equal(wheelchairMode,null);assert.equal(allowDetour,null);assert.deepEqual(validateConditions(legacy),legacy);
 const c=validateConditions({...legacy,wheelchair:true,wheelchairMode:"uncertainty_minimized",allowDetour:true});
 assert.equal(routeInput(c,[p("a"),p("b")],{start:p("a"),end:p("b")}).options.wheelchairMode,"uncertainty_minimized");
});
test("length weighting, zero and invalid numeric input",()=>{
 const x=assessWheelchair(e("ab","a","b",1));
 const y=assessWheelchair(e("ac","a","c",1,true));
 const group=(...pieces)=>uncertaintySummary(pieces);
 assert.deepEqual(group({distance:0,evidence:x}).unknownRatio,0);
 assert.equal(group({distance:20,evidence:x},{distance:20,evidence:y}).unknownRatio,.5);
 assert.equal(group({distance:20,evidence:x}).score,group({distance:10,evidence:x},{distance:10,evidence:x}).score);
 assert.equal(group({distance:20,evidence:x}).estimatedPassabilityProbability,null);
 assert.equal(wheelchairCost(20,x,"balanced"),wheelchairCost(10,x,"balanced")*2);
 for(const d of [-1,NaN,Infinity])assert.equal(wheelchairCost(d,x,"balanced"),Infinity);
});
