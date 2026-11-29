import assert from "node:assert/strict";
import test from "node:test";
import {createExternalGraphIndex, selectExternalRoutes, validateExternalRoute} from "../app/external-validation.ts";

const a = [126.9380,37.5658], b = [126.9385,37.5658], c = [126.9390,37.5658];
const shape = [a,b,c];
const p = (id,position) => ({id,position,kind:"node",name:id,source:"OSM"});
const e = (id,from,to, tags, access = "yes") => ({id,from,to,tags,access,
  wheelchair:tags.wheelchair==="yes"?true:null,slope:null,highway:tags.highway??"footway",source:"OSM",distance:44});
const makeRoute = (patch={}) => ({routeId:"candidate", provider:"ors", profile:"walk", origin:a, destination:c,
  geometry:shape, distanceMeters:88, durationSeconds:90, attribution:"OSM",providerGraphVersion:null,
  sourceTimestamp:"2026-11-30T00:00:00Z",pedestrianStatus:"provider_candidate",wheelchairStatus:"unknown",
  segmentEvidence:[],warnings:[],rawResponseReference:null,...patch});
const observations = patch => ({startIndex:0,endIndex:2,source:"provider",surface:null,smoothness:null,
  incline:null,kerb:null,steps:null,widthMeters:null,access:null,wayType:null,osmWayId:null,...patch});
const empty = {points:[],edges:[]};

test("coordinate order, lengths, snaps, and unknown entrance proof",()=>{
  const ok = validateExternalRoute(makeRoute(),empty);
  assert.equal(ok.eligible,true);
  assert.equal(ok.lastMeter.origin.lastMeterConnectionStatus,"unknown");
  assert.equal(ok.lastMeter.destination.verifiedEntrancePoint,null);
  assert.equal(ok.unknownRatio,1);
  assert.equal(ok.missingSegments.length,1);
  assert.equal(validateExternalRoute(makeRoute({geometry:shape.map(p=>[p[1],p[0]])}),empty).eligible,false);
  assert.ok(validateExternalRoute(makeRoute({geometry:[...shape].reverse()}),empty)
    .reasons.includes("geometry_endpoints_mismatch"));
  assert.equal(validateExternalRoute(makeRoute({distanceMeters:900}),empty).eligible,false);
  const known = validateExternalRoute(makeRoute(),empty,{verifiedOrigin:a,verifiedDestination:c});
  assert.equal(known.lastMeter.origin.lastMeterConnectionStatus,"verified");
  assert.equal(known.lastMeter.destination.lastMeterConnectionStatus,"verified");
});

test("steps and explicit access constraints veto routes while parallel proximity is tentative",()=>{
  const graph = {points:[p("a",a),p("b",b),p("c",c)],edges:[
    e("101:0","a","b",{highway:"footway",foot:"no"},"prohibited"),
    e("101:1","b","c",{highway:"footway",foot:"no"},"prohibited"),
  ]};
  const blocked = validateExternalRoute(makeRoute(),graph);
  assert.equal(blocked.eligible,false);
  assert.ok(blocked.reasons.includes("pedestrian_access_restricted"));
  const nearby = shape.map(([lon,lat])=>[lon,lat+0.000035]);
  const side = validateExternalRoute(makeRoute({geometry:nearby}),createExternalGraphIndex(graph));
  assert.equal(side.eligible,true);
  assert.equal(side.segments.some(s=>s.comparison==="unverifiable"),true);
  assert.equal(validateExternalRoute(makeRoute({segmentEvidence:[observations({steps:true})]}),empty,{avoidSteps:true}).eligible,false);
  assert.equal(validateExternalRoute(makeRoute({profile:"wheelchair",segmentEvidence:[observations({steps:true})]}),empty).eligible,false);
  assert.equal(validateExternalRoute(makeRoute({segmentEvidence:[observations({access:"permissive;private"})]}),empty).eligible,false);
  assert.equal(validateExternalRoute(makeRoute({profile:"wheelchair",wheelchairStatus:"provider_candidate"}),empty,
    {wheelchair:true,requireVerifiedWheelchair:true}).eligible,false);
});

test("overlapping provider evidence is combined, without pretending a grade band is a measured grade",()=>{
  const graph={points:[p("a",a),p("b",b),p("c",c)],edges:[
    e("101:0","a","b",{highway:"footway",surface:"asphalt",wheelchair:"yes"}),
    e("101:1","b","c",{highway:"footway",surface:"asphalt",wheelchair:"yes"}),
  ]};
  const route=makeRoute({profile:"wheelchair",segmentEvidence:[
    observations({surface:"asphalt"}),observations({osmWayId:"101"}),observations({incline:"4% to <7%"}),
  ]});
  const exact=validateExternalRoute(route,graph,{verifiedOrigin:a,verifiedDestination:c,maxSlope:5});
  assert.equal(exact.eligible,true);
  assert.equal(exact.segments.every(s=>s.evidence.surface==="asphalt"&&s.alignment==="osm_way"),true);
  assert.equal(exact.segments.every(s=>s.evidence.incline==="4% to <7%"),true);
  assert.ok(exact.warnings.includes("slope_unverified"));
  const denied=validateExternalRoute(route,graph,{maxSlope:3});
  assert.ok(denied.reasons.includes("slope_constraint"));
  assert.equal(validateExternalRoute(makeRoute({segmentEvidence:[observations({osmWayId:"101"})]}),graph)
    .wheelchairStatus,"unknown");
});

test("same corridor under resampling produces one recommendation and no duplicate alternatives",()=>{
  const one=validateExternalRoute(makeRoute(),empty);
  const two=validateExternalRoute(makeRoute({routeId:"second",geometry:[a,c]}),empty);
  const selected=selectExternalRoutes([one,two]);
  assert.equal(selected.recommended.route.routeId,"candidate");
  assert.equal(selected.duplicates.length,1);
  assert.equal(selected.alternatives.length,0);
  assert.equal(selectExternalRoutes([one,two],[shape]).recommended,null);
});
