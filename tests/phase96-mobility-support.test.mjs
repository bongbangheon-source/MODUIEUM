import assert from "node:assert/strict";
import {test} from "node:test";
import snapshot from "../data/phase1/sinchon-expansion/phase9-6/centers.json" with {type:"json"};
import {matchSupportCenters,isSupportQuestion,supportOperator,supportPosition} from "../app/mobility-support.ts";

const query = {origin:"",destination:"",position:null,vehicle:"any",eligibility:"",keyword:""};
const centers = [...snapshot.centers,supportOperator];

test("Sinchon pickup uses local coverage, never reverse-matches an outside destination",()=>{
  const matches=matchSupportCenters(centers,{...query,origin:"신촌역 2호선",destination:"서울특별시 마포구"});
  assert.deepEqual(matches.map(x=>[x.center.id,x.area]),[[supportOperator.id,"recorded"]]);
  const outside=matchSupportCenters(centers,{...query,origin:"서울 서대문구",destination:"경기도 고양시"});
  assert.equal(outside[0].area,"conditional");
});

test("uses typed vehicle and eligibility filters without inferring personal eligibility",()=>{
  const matches=matchSupportCenters(centers,{...query,origin:"서울특별시 강남구",vehicle:"lift",eligibility:"임산부"});
  assert.equal(matches[0].center.name,"강남세움복지관");
  assert.equal(matches[0].center.lift,3);
  assert.equal(matchSupportCenters(centers,{...query,origin:"신촌",vehicle:"lift"}).length,0);
  assert.equal(matchSupportCenters(centers,{...query,origin:"서울특별시 강남구",destination:"경기도 고양시",vehicle:"lift"}).length,0);
});

test("current position only infers the local map area and distance ranks after service coverage",()=>{
  const geo=[126.937,37.556];
  assert.equal(matchSupportCenters(centers,{...query,position:geo})[0].center.id,supportOperator.id);
  assert.equal(supportPosition([37.55,126.94]),null);
  assert.equal(supportPosition([NaN,37.55]),null);
  assert.equal(isSupportQuestion("신촌에서 장애인 콜택시를 이용하려면?"),true);
  assert.equal(isSupportQuestion("오늘 밤에도 이동지원 차량을 이용할 수 있어?"),true);
  assert.equal(isSupportQuestion("신촌에서 계단 없이 가는 길"),false);
});
