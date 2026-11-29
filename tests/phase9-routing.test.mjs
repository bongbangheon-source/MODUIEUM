import test from "node:test";
import assert from "node:assert/strict";
import { checkPassage, assessRouteEvidence, factsFromEdge } from "../app/route-accessibility.ts";
import { planRoute } from "../app/routing.ts";
import { validateExternalRoute } from "../app/external-validation.ts";
import { emptyConditions, routeInput, validateConditions } from "../app/mobility-chat.ts";

test("wheelchair limits distinguish hard failures, missing records and conflicts",()=>{
 assert.equal(checkPassage({steps:true},{wheelchair:true}).checks.steps,"failed");
 const r=checkPassage({width:"70 cm",kerb:"3 cm",slope:"7%"},{minWidthMeters:.8,maxKerbMeters:.02,maxSlope:6});
 assert.deepEqual(r.failed.sort(),["kerb","slope","width"]);
 assert.equal(checkPassage({elevator:true},{wheelchair:true}).checks.elevatorOperation,"unknown");
 assert.equal(checkPassage({elevator:true,elevatorOperational:false},{wheelchair:true}).checks.elevatorOperation,"failed");
 assert.equal(checkPassage({width:["70 cm","1 m"]},{minWidthMeters:.8}).checks.width,"conflicting");
 assert.equal(assessRouteEvidence([r],{originConnected:true,destinationConnected:true,allFactsVerified:true}).classification,"C");
 assert.equal(assessRouteEvidence([],{originConnected:true,destinationConnected:true,allFactsVerified:true}).classification,"B");
});
test("constraints exclude a known narrow footway and keep unknown dimensions unverified",()=>{
 const points=["a","b","c"].map((id,i)=>({id,kind:"node",position:[126.94+i*.0001,37.56]}));
 const e=(id,from,to,width)=>({id,from,to,access:"yes",source:"OSM",distance:10,highway:"footway",wheelchair:true,slope:0,
  tags:width?{width}:{}});
 const graph={points,edges:[e("ab","a","b","70 cm"),e("ac","a","c","1 m"),e("cb","c","b",null)]};
 const p={wheelchair:true,wheelchairMode:"balanced",minWidthMeters:.80,personalized:true};
 const result=planRoute(graph,"a","b",p);
 assert.equal(result.primary.distance,20);
 assert.equal(result.primary.level,"candidate");
 assert.equal(planRoute(graph,"a","b",{...p,wheelchairMode:"verified"}).reason,"unverified");
 assert.equal(factsFromEdge({...e("ab","a","b","5 m"),highway:"service"}).width,undefined);
});

test("external observed dimensions reject the candidate and explicit chat units reach routing",()=>{
 const origin=[126.94,37.56],destination=[126.9401,37.56];
 const route={routeId:"fixture",provider:"ors",profile:"wheelchair",origin,destination,geometry:[origin,destination],
   distanceMeters:9,durationSeconds:12,warnings:[],segmentEvidence:[{startIndex:0,endIndex:1,widthMeters:.7,kerb:"30 mm"}]};
 const result=validateExternalRoute(route,{points:[],edges:[]},{personalized:true,minWidthMeters:.8,maxKerbMeters:.02});
 assert.equal(result.eligible,false);
 assert(result.reasons.includes("physical_width_constraint")&&result.reasons.includes("physical_kerb_constraint"));
 const data=validateConditions({...emptyConditions,wheelchair:true,wheelchairType:"manual",minWidthMeters:.9,maxKerbMeters:.02});
 const a={id:"a",kind:"node",position:origin},b={id:"b",kind:"node",position:destination};
 assert.equal(routeInput(data,[a,b],{start:a,end:b}).options.wheelchairType,"manual");
 assert.equal(routeInput(data,[a,b],{start:a,end:b}).options.minWidthMeters,.9);
});
