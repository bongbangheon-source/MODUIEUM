import test from "node:test";
import assert from "node:assert/strict";
import {comparePlaces,matchPlace} from "../app/phase9-place-matching.ts";

const src = {source:"csv",id:"facility-1",name:"연세대학교",category:"university",position:[126.94,37.56],
  identifiers:[{namespace:"seoul:facility",value:"00042"}]};
const osm = {source:"osm",id:"42",name:"연세대학교",category:"university",position:[126.94008,37.56]};

test("same names and a nearby typed map point yield candidates, never automatic confirmation",()=>{
  assert.equal(comparePlaces(src,osm).status,"candidate");
  assert.equal(comparePlaces(src,{...osm,name:"무관한 시설"}).status,"unmatched");
  assert.equal(comparePlaces(src,{...osm,position:[126.95,37.56]}).status,"unmatched");
  assert.equal(comparePlaces(src,{...osm,category:undefined}).status,"unmatched");
});
test("stable identifiers are namespace qualified and retained exactly",()=>{
  assert.equal(comparePlaces(src,{...osm,identifiers:[{namespace:"local",value:"00042"}]}).status,"candidate");
  assert.equal(comparePlaces(src,{...osm,identifiers:[{namespace:"seoul:facility",value:"42"}]}).status,"conflicting");
  const exact = {...osm,identifiers:src.identifiers};
  assert.equal(comparePlaces(src,exact).status,"confirmed");
  assert.equal(comparePlaces(src,{...exact,position:[127.94,37.56]}).status,"conflicting");
});
test("facility position and separately numbered entrances are distinct even when coordinates agree",()=>{
  const point = {...src,positionRole:"entrance",entranceNumber:"1",level:"0"};
  assert.equal(comparePlaces(point,{...osm,positionRole:"representative",identifiers:src.identifiers}).status,"conflicting");
  assert.equal(comparePlaces(point,{...osm,positionRole:"entrance",entranceNumber:"3"}).status,"conflicting");
  assert.equal(comparePlaces(point,{...osm,positionRole:"entrance",level:"-1"}).status,"conflicting");
});
test("exact normalized address corroborates an exact known name, with no arbitrary geocoding",()=>{
  const basis = {source:"seoul",id:"11",name:"신촌 복지관",address:"서울특별시 서대문구 연세로 50"};
  const other = {source:"kakao",id:"994",name:"신촌복지관",address:"서울특별시 서대문구 연세로 ５０"};
  const result = comparePlaces(basis,other);
  assert.equal(result.status,"candidate");
  assert.equal(result.distanceMeters,null);
  assert.equal(result.signals.address,true);
});
test("multiple identifier-confirmed targets remain a review conflict",()=>{
  const result = matchPlace(src,[{...osm,identifiers:src.identifiers},{...osm,id:"43",identifiers:src.identifiers}]);
  assert.equal(result.status,"conflicting");
  assert.equal(result.target,null);
});
