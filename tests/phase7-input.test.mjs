import assert from "node:assert/strict";
import test from "node:test";
import {parseExternalSearch,providerMapPoint} from "../app/external-input.ts";
import {matchPhase7Landmarks,phase7Landmarks} from "../app/phase7-landmarks.ts";

const origin={position:[126.9368064,37.5604517],entranceId:"5799952872"};
const destination={position:[126.9456142,37.5568458]};
test("WGS84 validation and Kakao coordinate order",()=>{
  assert.deepEqual(providerMapPoint(origin.position),[37.5604517,126.9368064]);
  assert.ok(parseExternalSearch({origin,destination,wheelchair:true,avoidSteps:true,verifiedOnly:false}));
  assert.equal(parseExternalSearch({origin:{position:providerMapPoint(origin.position)},destination}),null);
  assert.equal(parseExternalSearch({origin,destination,wheelchair:false,verifiedOnly:true}),null);
  assert.equal(parseExternalSearch({origin,destination,maxDistance:-1}),null);
  assert.equal(parseExternalSearch({origin,destination,wheelchair:true,wheelchairMode:"verified"}).verifiedOnly,true);
  assert.equal(phase7Landmarks.find(place=>place.name==="신촌역 2호선 3번 출구")?.entranceId,"3404915395");
  assert.equal(phase7Landmarks.find(place=>place.name==="이대역 2호선 1번 출구")?.entranceId,undefined);
  assert.equal(matchPhase7Landmarks("서강대 정문",true)[0]?.id,"phase7:sogang");
  assert.equal(matchPhase7Landmarks("연세대 정문",true)[0]?.entranceId,"5799952872");
});
