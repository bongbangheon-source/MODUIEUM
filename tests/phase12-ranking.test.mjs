import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {rankWheelchairRoutes} from "../app/wheelchair-ranking.ts";

const archived=JSON.parse(readFileSync(new URL("../data/phase1/sinchon-expansion/phase11_5/live/route_candidates.json",import.meta.url)));
const p8=archived.service.find(r=>r.id==="P8-08"&&r.profile==="wheelchair").routes;
test("P8-08 historical displayed candidates rank by the visible score",()=>{
  assert.ok(p8[0].ranking.score<p8[1].ranking.score);
  const result=rankWheelchairRoutes(p8);
  const ranking=result.routes.map(r=>r.ranking.score);
  assert.deepEqual(ranking,[...ranking].sort((a,b)=>b-a));
  assert.equal(result.routes[0].id,p8[1].id);
  assert.deepEqual(result,rankWheelchairRoutes([...p8].reverse()));
});
test("actual score ties use stable route IDs after all evidence ties",()=>{
  const a={id:"a",geometry:[[126.935,37.55],[126.933,37.55]],distance:100,seconds:100,unknownRatio:1,
    originConnected:true,destinationConnected:true,knownSteps:false};
  const b={...a,id:"b",geometry:[[126.935,37.55],[126.935,37.56]]};
  const ranked=rankWheelchairRoutes([b,a]);
  assert.equal(ranked.summary.pairwiseResults[0].outcome,"tie");
  assert.equal(ranked.routes[0].id,"a");
});
