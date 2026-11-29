import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchStationPublicData, hasActiveExitClosure, parsePublicSheet, stationClosure } from "../app/station-public-data.ts";
import { explainStation, stationQuestion } from "../app/station-chat.ts";

test("accepts complete sheet data while preserving quoted values", () => {
  assert.deepEqual(parsePublicSheet('{result:"ok",page:{totalCount:1},list:[{CODE:"Keep: A, ]"},]}'), [{CODE:"Keep: A, ]"}]);
  assert.throws(() => parsePublicSheet('{result:"ok",page:{totalCount:2},list:[{CODE:"A"}]}'));
});

test("requires a date range and exact exit number to treat a closure as confirmed", () => {
  const notice = {BGNG_YMD:"2026-11-30 00:00:00",END_YMD:"2026-12-01",CLSG_PLC:"1번 출구"};
  const active = stationClosure(notice, "2026-11-30");
  assert.equal(hasActiveExitClosure({closures:[active]}, "1"), true);
  assert.equal(hasActiveExitClosure({closures:[active]}, "2"), false);
  assert.equal(stationClosure(notice, "2026-11-29").active, false);
  assert.equal(stationClosure({...notice, END_YMD:"2026-11-31"}, "2026-11-30").active, null);
  assert.equal(stationClosure({...notice, CLSG_PLC:"1번 출입구 부근"}, "2026-11-30").exit, null);
  assert.equal(hasActiveExitClosure({closures:null}, "1"), false);
});

test("station failures remain distinct from zero matches and chat cites only retrieved records", async () => {
  const result = await fetchStationPublicData("0240",async url =>
    url.includes("OA-22500") ? new Response('{result:"ok",page:{totalCount:0},list:[]}')
      : new Response(null,{status:503}),new Date("2026-11-29T16:00:00Z"));
  assert.deepEqual(result.restrooms, []);
  assert.equal(result.closures, null);
  assert.ok(result.exits.some(exit => exit.exit === 3));
  assert.equal(explainStation(result,null,"restrooms").source,result.sources.restrooms);
  assert.equal(explainStation(result,null,"closures").source,undefined);
  assert.equal(stationQuestion("신촌역에서 연세대학교까지 계단을 피해서 가고 싶어"),null);
  assert.equal(stationQuestion("연세대학교 장애인 화장실 알려줘"),null);
  assert.equal(stationQuestion("장애인 화장실이 있는 역을 찾아줘")?.stations.length,2);
  assert.equal(stationQuestion("이대역 승강기 작동 상태")?.topic,"elevators");
});
