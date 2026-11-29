import assert from "node:assert/strict";
import {test} from "node:test";
import {inspectionPriorities,rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";
import {evaluateWheelchairSegment} from "../app/wheelchair-segment-risk.ts";
import {checkPassage} from "../app/route-accessibility.ts";
import {compareLearningModels,validateLearningSplit,rankingFeatures,evaluateRankingModel} from "../app/wheelchair-learning.ts";
import {rankedAnswer,rankingIntent} from "../app/ranked-route-chat.ts";

const position=[126.937,37.55];
const makeRoute=(id,offset,extra={})=>({
  id,profile:"wheelchair",geometry:[position,[126.938+offset,37.552]],distance:100,seconds:120,unknownRatio:1,
  originConnected:true,destinationConnected:true,knownSteps:false,attribution:"OSM",...extra,
});
const osm={sourceId:"osm:way:test",sourceType:"osm",evidenceLevel:"documented",verificationMethod:"test"};
const measured={...osm,sourceId:"field:test",sourceType:"field",evidenceLevel:"measured",observedAt:"2026-01-01"};
const segment=(kind,facts=[],passage,limits={})=>evaluateWheelchairSegment("test",position,100,kind,facts,passage,limits);

test("grade B receives an independent default and invalid or violated routes are C",()=>{
  const b=makeRoute("b",0,{destinationConnected:false});
  const c=makeRoute("c",.002,{knownSteps:true});
  const invalid=makeRoute("invalid",0,{geometry:[position,position]});
  const r=rankWheelchairRoutes([invalid,b,c]);
  assert.equal(r.summary.selectedRouteId,"b");
  assert.equal(r.routes[0].ranking.grade,"B");
  assert.equal(r.routes[0].ranking.rank,1);
  assert.equal(r.routes[0].ranking.stability,null);
  assert.deepEqual(r.summary.excluded.map(x=>x.reason),["invalid_geometry","known_constraint_violation"]);
  assert.equal(rankWheelchairRoutes([invalid,c]).summary.selectedRouteId,null);
  assert.match(rankedAnswer("explain",r.routes).text,/접속 미확인/);
});

test("short high-risk candidate loses to lower known risk and all weights expose the result",()=>{
  const s=segment("crossing",[{attribute:"kerb",value:"raised",source:osm}]);
  const short=makeRoute("short",0,{distance:35,segmentRisks:[s]});
  const long=makeRoute("long",.003);
  const r=rankWheelchairRoutes([short,long]);
  assert.equal(r.summary.selectedRouteId,"long");
  assert.equal(r.summary.pairwiseResults[0].outcome,"known_risk");
  assert.ok(r.summary.pairwiseResults[0].knownRiskDifference<0);
  assert.equal(r.routes[0].ranking.stability,1);
  assert.equal(r.summary.rankingStability.length,7);
  assert.deepEqual(r.routes,rankWheelchairRoutes([long,short]).routes);
});

test("duplicates and contradictory measurements do not inflate evidence",()=>{
  const width={attribute:"width",value:"100 cm",source:osm};
  const equal={...width,value:1,unit:"m"};
  const different={...width,value:"0.8 m",source:measured};
  const a=segment("ordinary",[width]);
  const b=segment("ordinary",[width,equal,width]);
  assert.equal(b.evidenceQuality,a.evidenceQuality);
  assert.equal(b.knownRisk,a.knownRisk);
  assert.deepEqual(b.accessibilityEvidence.find(x=>x.attribute==="width").sourceIds,[osm.sourceId]);
  const conflict=segment("ordinary",[width,different]);
  assert.equal(conflict.accessibilityEvidence.find(x=>x.attribute==="width").state,"conflicting");
  assert.ok(conflict.unknownRiskIndicators.includes("width"));
  assert.equal(conflict.lastObservedAt,measured.observedAt);
  assert.equal(a.lastObservedAt,null);
});

test("critical connection uncertainty carries weight without fabricating a known hazard",()=>{
  const crossing=segment("crossing");
  const ordinary=segment("ordinary");
  assert.equal(crossing.knownRisk,0);
  assert.ok(crossing.unknownRiskIndicators.includes("two_sided_kerb"));
  const a=makeRoute("crossing",0,{segmentRisks:[crossing]});
  const b=makeRoute("ordinary",.003,{segmentRisks:[ordinary]});
  const results=rankWheelchairRoutes([a,b]);
  assert.equal(results.summary.selectedRouteId,"ordinary");
  const findings=inspectionPriorities([a,b],results.routes);
  assert.ok(findings.some(f=>f.decisive&&f.blockedChoiceId==null));
  assert.equal(ordinary.userConstraintCompatibility,"unknown");
});

test("same recorded width is ranked or rejected according to the supplied profile",()=>{
  const facts={access:"yes",wheelchair:"yes",width:"1m"};
  const observation={attribute:"width",value:"1m",source:osm};
  const narrow={wheelchair:true,minWidthMeters:1.2};
  const flexible={wheelchair:true,minWidthMeters:.9};
  const evaluate=limits=>rankWheelchairRoutes([makeRoute("test",0,{segmentRisks:[
    segment("ordinary",[observation],checkPassage(facts,limits),limits)]})]);
  assert.equal(evaluate(narrow).summary.hardRejected,1);
  assert.equal(evaluate(flexible).summary.selectedRouteId,"test");
  for(const prompt of ["왜 이 경로가 1순위야?","2순위보다 얼마나 좋은 거야?","어떤 점에서 더 좋아?",
    "경로의 위험 요소는 뭐야?","내 조건에 가장 적합한 경로가 뭐야?","추천을 정확하게 하려면 무엇을 더 확인해야 해?"])
    assert.equal(rankingIntent(prompt),"explain",prompt);
});

test("future learning gates require consent, verified observations and separated corridors",()=>{
  const left=rankingFeatures(makeRoute("left",0));
  const pair={id:"a",consent:true,source:"field",approved:true,observedAt:"2026-01-01",corridor:"x",
    segmentIds:["one"],profile:"manual",left,right:{...left,distance:200},preferred:"left",leftFailed:false,
    rightFailed:true,leftObstacle:false,rightObstacle:true};
  assert.equal(validateLearningSplit([{...pair,consent:false}],[]),"unverified_or_invalid_observation");
  assert.equal(validateLearningSplit([pair],[{...pair,id:"b",corridor:"y"}]),"geographic_leakage");
  assert.equal(validateLearningSplit([pair],[{...pair,id:"b",corridor:"y",segmentIds:["two"]}]),"temporal_leakage");
  const model={version:"test",score:x=>x.distance};
  assert.equal(evaluateRankingModel(model,[pair]).accuracy,1);
  assert.equal(compareLearningModels(model,model,[pair],[]).reason,"insufficient_verified_pairs");
});