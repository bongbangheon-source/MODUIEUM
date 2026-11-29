import fs from "node:fs/promises";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {parseEnv} from "node:util";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const final=process.argv.includes("--final");
const dir=new URL(final?"../../final/":"phase16_5/",root);
const read=async (path)=>JSON.parse(await fs.readFile(new URL(path,root),"utf8"));
const write=(name,value)=>fs.writeFile(new URL(name+".json",dir),JSON.stringify(value,null,2)+"\n");
const baseline=process.argv.includes("--before");
const legacy=await read("phase16/live/route_candidates.json"), service=await read("phase16/live/service_runs.json");
const groups=[
  ...[...legacy.ae,...legacy.service].filter(r=>r.profile==="wheelchair"&&r.routes.length).map(r=>({...r,group:"legacy"})),
  ...service.places.slice(0,21).map(r=>({...r,group:"place"})),
  ...service.profiles.filter(r=>r.id==="companion_explicit_distance").map(r=>({...r,group:"profile"})),
];
const sample=["A","P8-08","PLACE-12","PLACE-2","PLACE-14","B","PLACE-3","companion_explicit_distance"];
const port=3472, url="http://127.0.0.1:"+port;
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(port)],
 {stdio:"ignore",windowsHide:true,env:{...process.env,MODUIEUM_ROUTE_REPLAY_AT:"2026-11-29T19:10:55.453Z",
   ...(final?{OPENAI_API_KEY:"",KAKAO_REST_API_KEY:""}:{})}});
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function measure(row){
  const outcomes=[];
  for(const trace of row.traces){
    const start=performance.now();
    const res=await fetch(url+"/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...trace.profile,localOnly:true}),signal:AbortSignal.timeout(30_000)});
    assert.ok(res.ok,row.id);
    const value=await res.json();
    const elapsedMs=performance.now()-start;
    assert.ok(value.routes.every(r=>!r.routeAssessment?.failed.length&&r.knownSteps!==true&&
      !r.segmentRisks?.some(s=>s.userConstraintCompatibility==="failed")),row.id);
    outcomes.push({elapsedMs,searchMs:value.trace.timing.searchAndEvidence??null,rankingMs:value.trace.timing.ranking??null,
      count:value.routes.length,status:value.movementStatus,ids:value.routes.map(r=>r.id),
      digest:digest([value.routes,value.movementStatus,value.failureCodes,value.rankingSummary])});
  }
  return outcomes;
}
const pause=n=>new Promise(r=>setTimeout(r,n));
function aggregate(cases,key){
  const nums=cases.flatMap(x=>x.iterations.flat().map(m=>m[key]).filter(n=>n!==null)).sort((a,b)=>a-b);
  return {n:nums.length,median:nums.length?nums[Math.floor(nums.length/2)]:null,p95:nums.length?nums[Math.ceil(nums.length*.95)-1]:null};
}
try{
  let ready=false;
  for(let i=0;i<40;i++){try{if((await fetch(url)).ok){ready=true;break;}}catch{}await pause(250);}
  assert.ok(ready,"server did not start");
  const api={};
  if(final){
    const probe=async(name,path,body,expected,headers={})=>{
      const result=await fetch(url+path,body===undefined?{}:{method:"POST",headers:{"content-type":"application/json",...headers},body});
      assert.equal(result.status,expected,name);
      api[name]={httpStatus:result.status,nosniff:result.headers.get("x-content-type-options")==="nosniff"};
      return result.json();
    };
    await probe("invalidCoordinate","/api/external-routes",JSON.stringify({origin:{position:[0,0]},destination:{position:[126.9,37.55]}}),400);
    await probe("oversizeBody","/api/external-routes",JSON.stringify({data:"x".repeat(4200)}),413);
    await probe("crossSite","/api/mobility","{}",403,{"sec-fetch-site":"cross-site"});
    await probe("noAiKey","/api/mobility",JSON.stringify({message:"계단 없는 길"}),503);
    const fallback=await probe("localPlaceFallback","/api/places?q=Snow%20Mounteen",undefined,200);
    assert.ok(fallback.places.some(p=>p.name==="Snow Mounteen")&&fallback.status==="provider_unavailable");
    const manifest=JSON.parse(await fs.readFile(".next/server/app/api/external-routes/route.js.nft.json","utf8")).files;
    assert.ok(manifest.some(file=>file.endsWith("/phase7/route_candidate_validation.json")));
    assert.ok(!manifest.some(file=>/(?:^|[/\\])\.env(?:\.|$)/.test(file)));
    const env={};
    for(const file of [".env",".env.local",".env.production",".env.production.local"]){
      const body=await fs.readFile(file,"utf8").catch(()=>null);
      if(body)Object.assign(env,parseEnv(body));
    }
    const secrets=Object.entries({...env,...process.env}).filter(([name,value])=>!name.startsWith("NEXT_PUBLIC_")&&
      /^(?:OPENAI_|KAKAO_REST_|SUPABASE_|ORS_|OPENROUTESERVICE_|DATA_GO_KR_|SEOUL_|ACCESSIBILITY_CLOUD_|VALHALLA_)/
        .test(name)&&/(?:KEY|TOKEN|SECRET|CLIENT_ID)$/.test(name)&&value?.length>=8);
    const homepage=await (await fetch(url)).text();
    const assets=await fs.readdir(".next/static",{recursive:true});
    const hits=new Set(secrets.filter(([,value])=>homepage.includes(value)).map(([name])=>name));
    for(const file of assets.filter(f=>/\.(?:js|css|map)$/.test(f))){
      const content=await fs.readFile(".next/static/"+file,"utf8");
      for(const [name,value] of secrets)if(content.includes(value))hits.add(name);
    }
    assert.equal(hits.size,0,"server values matched public artifacts");
    api.clientSecretScan={serverValuesChecked:secrets.length,matchedPublicArtifacts:hits.size,includesHomeHtml:true,
      savedRouteInDeploymentTrace:true,environmentFileInRouteTrace:false};
  }
  for(const id of sample)await measure(groups.find(r=>r.id===id));
  const cases=sample.map(id=>({id,group:groups.find(r=>r.id===id).group,iterations:[]}));
  for(let run=0;run<5;run++)for(const entry of cases)entry.iterations.push(await measure(groups.find(r=>r.id===entry.id)));
  const aggregateGroups=Object.fromEntries(["all","legacy","place","profile"].map(group=>{
    const selected=cases.filter(c=>group==="all"||c.group===group);
    return [group,Object.fromEntries(["elapsedMs","searchMs","rankingMs"].map(key=>[key,aggregate(selected,key)]))];
  }));
  const verification=[];
  for(const row of groups)verification.push({id:row.id,group:row.group,archivedCount:row.routes.length,outcomes:await measure(row)});
  const path="phase16_5/performance_before_after.json";
  await fs.mkdir(dir,{recursive:true});
  if(baseline){
    await write("performance_before_after",{scope:"same production Node build mode and frozen KST time; no live providers",
      before:{cases,aggregates:aggregateGroups,verification}});
  }else{
    const archive=await read(path);
    const expected=archive.before.verification??(await read("phase16_5/essential_regression.json")).rows
      .map(row=>({id:row.id,outcomes:row.after}));
    const rows=verification.map((row,i)=>{
      const prior=expected[i];
      assert.equal(row.id,prior.id);
      const identical=row.outcomes.every((x,j)=>x.digest===prior.outcomes[j].digest);
      assert.ok(identical,row.id+" response changed");
      return {id:row.id,group:row.group,archivedCount:row.archivedCount,identical,after:row.outcomes};
    });
    await write(final?"essential-tests":"essential_regression",{api,knownHardViolations:0,legacyRetained:rows.filter(r=>r.group==="legacy"&&r.identical).length,
      placeCases:rows.filter(r=>r.group==="place").length,placeWithCandidates:rows.filter(r=>r.group==="place"&&r.archivedCount>0).length,
      unchangedResponseDigests:rows.every(r=>r.identical),rows});
    delete archive.before.verification;
    if(final)await write("performance-summary",{scope:archive.scope,phase16:archive.before.aggregates,
      phase16_5:archive.after.aggregates,phase17:aggregateGroups,cases});
    else await write("performance_before_after",{...archive,after:{cases,aggregates:aggregateGroups}});
  }
  console.log(JSON.stringify(aggregateGroups));
}finally{child.kill();}
