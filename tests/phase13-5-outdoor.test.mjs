import assert from "node:assert/strict";
import {test} from "node:test";
import {allowsExperimentalConnector,endpointType,movementStatus,outdoorCandidates,outdoorLastMeter} from "../app/outdoor-routing.ts";
import {routeReference} from "../app/route-reference.ts";

test("reference joins both partial paths and their endpoints with separate gaps",()=>{
  const a=[126.93,37.55], b=[126.931,37.55], c=[126.932,37.55], d=[126.933,37.55];
  const e=[126.934,37.55], f=[126.935,37.55];
  assert.deepEqual(routeReference(a,f,{originPartial:[b,c],destinationPartial:[d,e]}),
    {sections:[[b,c],[d,e]],gaps:[[a,b],[c,d],[e,f]]});
  assert.deepEqual(routeReference(a,f),{sections:[],gaps:[[a,f]]});
});

test("experimental entrance connector rejects separation, mapped obstacles and excessive distance",()=>{
  const entrance=[126.94,37.56], walkway=[126.94006,37.56];
  const tags={entrance:"yes"};
  assert.equal(allowsExperimentalConnector(tags,entrance,walkway,[],[]),true);
  assert.equal(allowsExperimentalConnector({...tags,level:"1"},entrance,walkway,[],[]),false);
  assert.equal(allowsExperimentalConnector(tags,entrance,[126.941,37.56],[],[]),false);
  assert.equal(allowsExperimentalConnector(tags,entrance,walkway,[],[[126.94003,37.56]]),false);
  assert.equal(allowsExperimentalConnector(tags,entrance,walkway,
    [[[126.94003,37.55999],[126.94003,37.56001]]],[]),false);
});
import {parseExternalSearch} from "../app/external-input.ts";
import {rankedAnswer} from "../app/ranked-route-chat.ts";

const position=[126.937,37.55];
const offset=i=>[position[0]+i*.000045,position[1]];
const point=(id,i,tags={})=>({id,position:offset(i),tags,kind:"node"});
const edge=(id,from,to,extra={})=>({id,from,to,distance:4,highway:"footway",tags:{},access:"yes",wheelchair:null,...extra});
test("old entrance IDs retain their scope and plain coordinates need no ID",()=>{
  const input=parseExternalSearch({origin:{position},destination:{position:offset(3),entranceId:"123"}});
  assert.equal(endpointType(input.origin),"OUTDOOR_POINT");
  assert.equal(endpointType(input.destination),"FACILITY_ENTRANCE");
  assert.equal(endpointType({...input.destination,placeId:"phase7:ewha"}),"TRANSIT_ACCESS");
  assert.equal(endpointType({...input.destination,placeId:"phase8:science-b1"}),"INDOOR_DESTINATION");
  assert.equal(parseExternalSearch({origin:{position,type:"unsupported"},destination:{position:offset(3)}}),null);
});
test("exact unique outdoor vertex has topology; near endpoint has no implied connector",()=>{
  const nodes=new Map([["a",point("a",0)],["b",point("b",2)],["c",point("c",3)]]);
  const edges=new Map([["ab",edge("ab","a","b")],["bc",edge("bc","b","c")]]);
  const options={wheelchair:true};
  const exact=outdoorCandidates(position,edges,nodes,options);
  assert.deepEqual(exact.map(r=>r.node.id),["a"]);
  assert.equal(outdoorLastMeter({position},exact[0]).status,"verified_osm_topology");
  const nearPoint=[offset(1)[0],offset(1)[1]+.00002];
  const nearby=outdoorCandidates(nearPoint,edges,nodes,options);
  assert.equal(nearby.length,3);
  assert.ok(nearby.every(x=>!x.documented));
  const end=outdoorLastMeter({position:offset(1)},nearby[0]);
  assert.equal(end.status,"candidate_connection");
  assert.equal(movementStatus(end,end,false),"endpoint_unverified");
  assert.equal(movementStatus(end,end,true),"approach_only");
});
test("stair, indoor, bridge and driveway do not supply outdoor snap edges",()=>{
  const nodes=new Map([["a",point("a",0)],["b",point("b",1)],["c",point("c",2,{level:"1"})]]);
  const choices=[edge("steps","a","b",{highway:"steps"}),edge("indoor","a","c",{tags:{indoor:"yes"}}),
    edge("bridge","a","b",{tags:{bridge:"yes"}}),edge("driveway","a","b",{highway:"service"}),
    edge("private","a","b",{access:"prohibited"}),edge("wide_required","a","b",{tags:{width:"0.65 m"}})];
  assert.deepEqual(outdoorCandidates(position,new Map(choices.map(x=>[x.id,x])),nodes,{wheelchair:true,minWidthMeters:1}),[]);
});
test("chat describes a blocked entry separately from an outside route",()=>{
  const candidate={id:"test",distance:20,seconds:30,movement:{status:"approach_only",destinationEntry:"restricted"}};
  const answer=rankedAnswer("explain",[candidate],candidate);
  assert.equal(answer.routeId,"test");
  assert.match(answer.text,/이용이 제한/);
  assert.match(answer.text,/실외/);
});
