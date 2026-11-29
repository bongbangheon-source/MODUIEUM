import assert from "node:assert/strict";
import {test} from "node:test";
import {fetchCanopies,fetchCenters,normalizeFacilityDetail,normalizeCanopy,normalizeCenter} from "../app/public-data-portal.ts";

test("facility details require the exact upstream facility identity",()=>{
  const xml='<facInfoList><resultCode>0</resultCode><servList><srvInstId>1144011100-1-00010001</srvInstId><evalInfo>승강기, 장애인사용가능화장실</evalInfo></servList></facInfoList>';
  assert.deepEqual(normalizeFacilityDetail(xml,"1144011100-1-00010001"),["승강기","장애인사용가능화장실"]);
  assert.deepEqual(normalizeFacilityDetail(xml,"1144011100-1-00010002"),[]);
  assert.throws(()=>normalizeFacilityDetail(xml.replace("<resultCode>0","<resultCode>30"),"1144011100-1-00010001"));
});

test("canopy uses line and exact station and marks contradictory reported widths",()=>{
  const one={"역명":"신촌","호선":2,"출입구 번호":"3","출입구폭(m)":"4.1","캐노피 종류":"표준형"};
  const result=normalizeCanopy([one,{...one,"호선":1},{...one,"출입구폭(m)":"5.1"}],"신촌");
  assert.equal(result.length,1);
  assert.equal(result[0].conflict,true);
  assert.equal(result[0].width,null);
});

test("center paging checks completeness, preserves zero, and drops unsafe contact links",async t=>{
  const oldKey=process.env.DATA_GO_KR_SERVICE_KEY;
  process.env.DATA_GO_KR_SERVICE_KEY="local_test_key";
  t.after(()=>{if(oldKey===undefined)delete process.env.DATA_GO_KR_SERVICE_KEY; else process.env.DATA_GO_KR_SERVICE_KEY=oldKey;});
  const pages=[];
  const rows=(page,n)=>Array.from({length:n},(_,i)=>({tfcwkerMvmnCnterNm:"센터"+page+"-"+i,liftVhcleCo:"0"}));
  const all=await fetchCenters(async (url,options)=>{
    assert.equal(url.origin,"https://api.data.go.kr");
    assert.equal(options.redirect,"error");
    const page=Number(url.searchParams.get("pageNo"));
    pages.push(page);
    return Response.json({header:{resultCode:"00"},body:{pageNo:page,totalCount:101,
      items:{item:rows(page,page===1?100:1)}}});
  });
  assert.deepEqual(pages,[1,2]);
  assert.equal(all.length,101);
  assert.equal(all[0].lift,0);
  assert.equal(normalizeCenter({tfcwkerMvmnCnterNm:"예",rceptItnadr:"javascript:alert(1)"}).website,null);
  await assert.rejects(fetchCenters(async()=>Response.json({header:{resultCode:"00"},body:{pageNo:1,totalCount:1,items:{}}})));
  await assert.rejects(fetchCanopies("신촌", async()=>Response.json({matchCount:2,data:[]})));
});
