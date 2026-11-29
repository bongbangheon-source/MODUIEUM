import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchMetroElevators } from "../app/metro-elevators.ts";

test("reads only elevators and keeps unknown operation separate", async () => {
  const result = await fetchMetroElevators("0240", async (url, options) => {
    assert.equal(url.origin, "https://data.seoul.go.kr");
    assert.equal(url.searchParams.get("txtFilter"), "0240");
    assert.equal(options.redirect, "error");
    return new Response(`{result:"ok",page:{totalCount:3},list:[
      {STN_CD:"0240",ELVTR_SE:"EV",ELVTR_NM:"A",USE_YN:"사용가능"},
      {STN_CD:"0240",ELVTR_SE:"EV",ELVTR_NM:"B",USE_YN:""},
      {STN_CD:"0240",ELVTR_SE:"ES",ELVTR_NM:"C",USE_YN:"사용가능"}]}`);
  });
  assert.deepEqual(result.elevators.map(elevator => elevator.status), ["사용가능", "미확인"]);
  assert.equal(result.observedAt, null);
});

test("rejects partial, mismatched and unavailable station data", async () => {
  for (const response of [
    new Response('{result:"ok",page:{totalCount:2},list:[{STN_CD:"0240",ELVTR_SE:"EV"}]}'),
    new Response('{result:"ok",page:{totalCount:1},list:[{STN_CD:"0241",ELVTR_SE:"EV"}]}'),
    new Response(null, {status: 429}),
  ]) {
    await assert.rejects(fetchMetroElevators("0240", async () => response));
  }
});
