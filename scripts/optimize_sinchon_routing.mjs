import fs from "node:fs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {planRoute} from "../app/routing.ts";
import {makeDataset} from "./phase6_dataset.mjs";
import {auditTier2,createRoutingModel,stagedRoute,validateParameters} from "./phase6_routes.mjs";
import {evaluateEvidence} from "./phase6_evidence.mjs";
import {createFixtureWalkingProvider,externalWalkingCandidate} from "./phase6_external.mjs";

const base=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const output=new URL("phase6/",base);
const read=file=>JSON.parse(fs.readFileSync(new URL(file,base),"utf8"));
const config=JSON.parse(fs.readFileSync(new URL("phase6_config.json",import.meta.url),"utf8"));
const baseline=validateParameters(config.initialPolicy);
const space=config.space;
const csvCell=value=>'"'+String(value??"").replaceAll('"','""')+'"';
function write(file,body) {
  const target=new URL(file,output), tmp=new URL(file+".tmp",output);
  fs.writeFileSync(tmp,body);
  fs.renameSync(tmp,target);
}
const json=(file,value)=>write(file,JSON.stringify(value,null,2)+"\n");
const csv=(file,rows)=>{
  if(!rows.length)return write(file,"");
  const keys=[...new Set(rows.flatMap(Object.keys))];
  write(file,[keys.map(csvCell).join(","),...rows.map(r=>keys.map(k=>csvCell(r[k])).join(","))].join("\n")+"\n");
};
function rng(seed) {
  let n=seed>>>0;
  return ()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/2**32;};
}
const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const quantile=(values,q)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]:null;
const key=p=>JSON.stringify(Object.keys(baseline).map(k=>p[k]));
const rate=(n,d)=>n/d;
const signature=result=>result.edgeIds?.join(",")??result.reason;
const modelCoverage=metrics=>metrics.coverage;
const rank=(a,b)=>modelCoverage(b)-modelCoverage(a)||(a.unknownRatio??1)-(b.unknownRatio??1)||
  (a.detour??Infinity)-(b.detour??Infinity)||(b.stability??1)-(a.stability??1)||a.key.localeCompare(b.key);
const comparisonBase=["distance","phase4_balanced","phase4_uncertainty_minimized","phase55_graph"];
const materialProgress=(a,b)=>a.coverage>b.coverage||
  (a.coverage===b.coverage&&((b.unknownRatio-a.unknownRatio)>=0.001||
    (a.unknownRatio<=b.unknownRatio&&(b.detour-a.detour)>=0.001)));

export function loadInputs() {
  const names=["phase5_5/pedestrian_nodes.geojson","phase5_5/pedestrian_edges.geojson",
    "phase5_5/connection_candidates.geojson","phase5_5/network_validation.json","phase5_5/route_validation.json",
    "phase5_5/walking_access_review.geojson","phase5_5/connection_evidence.csv","sinchon_osm_expanded.json",
    "phase5/phase5_graph_validation.json"];
  const manifest=Object.fromEntries(names.map(name=>[name,
    createHash("sha256").update(fs.readFileSync(new URL(name,base))).digest("hex")]));
  const nodeLayer=read(names[0]), edgeLayer=read(names[1]);
  const nodes=new Map(nodeLayer.features.map(f=>[String(f.id),{id:String(f.id),position:f.geometry.coordinates,
    component:f.properties.component_id,type:f.properties.nodeType,tags:f.properties.tags}]));
  const edges=edgeLayer.features.map(f=>{
    const p=f.properties;
    return {id:f.id,from:String(p.from_node_id),to:String(p.to_node_id),distance:p.distance_m,
      highway:p.highway,way:String(p.osm_way_id),type:p.edgeType,
      access:p.pedestrian_access,walkingAdmission:p.walking_admission,tags:p.osm_tags,
      wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,
      slope:p.slope==="unknown"?null:p.slope,status:p.verification_status,source:p.source};
  });
  const prior=read(names[3]);
  const components=new Map();
  for(const node of nodes.values())components.set(node.component,(components.get(node.component)??0)+1);
  const frequency=predicate=>edges.filter(predicate).length;
  const measured={nodes:nodes.size,edges:edges.length,components:components.size,largest:Math.max(...components.values()),
    sidewalk:frequency(e=>e.type==="sidewalk"),footway:frequency(e=>e.type==="footway"),
    crossing:frequency(e=>e.type==="crossing"),steps:frequency(e=>e.type==="steps"),
    wheelchairYes:frequency(e=>e.wheelchair===true),wheelchairNo:frequency(e=>e.wheelchair===false),
    wheelchairUnknown:frequency(e=>e.wheelchair===null)};
  assert.deepEqual(measured,{nodes:17484,edges:17799,components:441,largest:13454,sidewalk:2468,
    footway:12371,crossing:926,steps:1464,wheelchairYes:1,wheelchairNo:14,wheelchairUnknown:17784});
  return {nodes,edges,prior,priorRoutes:read(names[4]),diagnostics:read(names[2]).features,
    ways:read(names[7]).elements.filter(x=>x.type==="way"),manifest,measured,snapshot:edgeLayer.snapshot_at};
}

function metrics(rows,model,params,collect=false) {
  const results=rows.map(row=>model.compute(row,params));
  const ok=results.filter(r=>!r.reason);
  const times=results.map(r=>r.ms);
  const found=ok.length;
  const violations={access:0,stairs:0,wheelchair:0,unsupported:0};
  for(const r of ok)for(const k of Object.keys(violations))violations[k]+=r.violations[k];
  const ms=Object.values(violations).some(Boolean);
  assert(!ms);
  return {n:rows.length,found,coverage:rate(found,rows.length),unknownRatio:mean(ok.map(r=>r.unknownRatio)),
    u:mean(ok.map(r=>r.u)),m:mean(ok.map(r=>r.m)),xMissingRatio:mean(ok.map(r=>r.xMissingRatio)),
    detour:mean(ok.map(r=>r.detour)),meanMs:mean(times),p95Ms:quantile(times,.95),rssBytes:process.memoryUsage().rss,
    violations,failures:Object.fromEntries([...new Set(results.filter(r=>r.reason).map(r=>r.reason))]
      .map(reason=>[reason,results.filter(r=>r.reason===reason).length])),
    fingerprint:createHash("sha256").update(JSON.stringify(results.map(signature))).digest("hex"),
    ...(collect?{results:rows.map((row,i)=>({id:row.id,category:row.category,block:row.block,...results[i]}))}:{})};
}

function pareto(rows) {
  const vector=r=>[-r.coverage,r.unknownRatio??1,r.detour??Infinity,-r.stability,r.p95Ms??Infinity];
  return rows.filter(x=>!rows.some(y=>{
    if(x===y)return false;
    const a=vector(x),b=vector(y);
    return b.every((n,i)=>n<=a[i])&&b.some((n,i)=>n<a[i]);
  }));
}

async function main() {
  const input=loadInputs();
  const {nodes,edges,prior,priorRoutes,diagnostics}=input;
  const tier2=auditTier2(nodes,edges,input.ways);
  const core=createRoutingModel(nodes,edges), expanded=tier2.additions.length
    ? createRoutingModel(nodes,[...edges,...tier2.additions],"wheelchair",false):core;
  const walk=createRoutingModel(nodes,edges,"walk");
  const walkExpanded=tier2.additions.length?createRoutingModel(nodes,[...edges,...tier2.additions],"walk",false):walk;
  const dataset=makeDataset(nodes,edges,config.seed,config.pairsPerBlock);
  assert.equal(new Set(dataset.rows.map(r=>[r.from,r.to].sort().join(","))).size,dataset.rows.length);
  assert(dataset.rows.length>=100);
  const groups=Object.fromEntries(["train","validation","test"].map(split=>[split,dataset.rows.filter(r=>r.split===split)]));
  const {rows:datasetRows,...splitDetail}=dataset;
  csv("od_benchmark_dataset.csv",datasetRows);
  json("dataset_split.json",splitDetail);
  json("optimization_config.json",{...config,snapshot:input.snapshot,inputHashes:input.manifest});
  json("parameter_search_space.json",{...space,phase4Benchmarks:[0,1,16],
    qRules:"Separate weight sweep in connection_evaluation.json. M is constant for an explicit shared-node graph."});

  const pre=[...core.parts.values()];
  const stats=values=>{
    const average=mean(values);
    return {mean:average,variance:mean(values.map(v=>(v-average)**2)),
      min:Math.min(...values),max:Math.max(...values)};
  };
  const u=stats(pre.map(p=>p.u));
  const m=stats(pre.map(p=>p.m));
  const xValues=pre.filter(p=>p.x!==null).map(p=>p.x);
  const eligible=pre.filter(p=>p.accessibility.state!=="verified_inaccessible");
  const distribution={u,uEligibleWheelchair:stats(eligible.map(p=>p.u)),m,x:{count:xValues.length,missing:pre.length-xValues.length,
    ...(xValues.length?stats(xValues):{})},wheelchair:input.measured};
  json("parameter_identifiability.json",distribution);
  const random=rng(config.seed);
  const choose=items=>items[Math.floor(random()*items.length)];
  const names=Object.keys(space), rows=[], seen=new Set(), signatures=new Map();
  const stream=new URL("simulation_results.jsonl",output);
  write("simulation_results.jsonl","");
  function record(params,stage,label) {
    validateParameters(params);
    const id=key(params);
    if(seen.has(id))return false;
    seen.add(id);
    const result=metrics(groups.train,core,params,true);
    const base=signatures.values().next().value;
    const sig=result.results.map(signature);
    const stability=base?rate(sig.filter((v,i)=>v===base[i]).length,sig.length):1;
    signatures.set(id,sig);
    delete result.results;
    const row={stage,label,key:id,params,...result,stability};
    rows.push(row);
    fs.appendFileSync(stream,JSON.stringify(row)+"\n");
    return true;
  }
  record(baseline,1,"phase4_balanced");
  record({...baseline,alpha:0},1,"distance");
  record({...baseline,alpha:16},1,"phase4_uncertainty_minimized");
  let stopReason="maximum stages";
  for(let stage=1;stage<=3;stage++){
    let accepted=stage===1?3:0, attempts=0, stale=0;
    let priorBest=[...rows].sort(rank)[0];
    while(accepted<config.perStage&&attempts++<3000){
      let params;
      if(stage===1){
        params=Object.fromEntries(names.map(k=>[k,choose(space[k])]));
      }else {
        const top=[...rows].sort(rank).slice(0,stage===2?20:8);
        const incumbent=choose(top).params;
        const vary=stage===2?new Set([choose(names),choose(names),choose(names)]):new Set([choose(names),choose(names)]);
        params=Object.fromEntries(names.map(k=>[k,vary.has(k)?choose(space[k]):incumbent[k]]));
        if(attempts>1000)params=Object.fromEntries(names.map(k=>[k,choose(space[k])]));
      }
      if(!record(params,stage,"search"))continue;
      accepted++;
      const current=rows.at(-1);
      if(materialProgress(current,priorBest)){
        priorBest=current;
        stale=0;
      }else stale++;
      if(stale>=config.plateauPatience&&stage===3){
        stopReason="plateau after "+stale+" accepted candidates in stage "+stage;
        break;
      }
    }
    json("checkpoint.json",{stage,completed:rows.length,attempts,stopReason,
      bestTraining:[...rows].sort(rank).slice(0,5).map(r=>r.key)});
    console.log("search stage",stage,"cumulative",rows.length);
  }

  const top=[...rows].sort(rank).slice(0,5);
  const selectionPool=[...new Map([...top,rows[0]].map(r=>[r.key,r])).values()];
  const validations=selectionPool.map(r=>({label:r.label,key:r.key,params:r.params,
    ...metrics(groups.validation,core,r.params,true)}));
  const repeated=config.repeatSeeds.flatMap(seed=>{
    const sample=makeDataset(nodes,edges,seed,config.pairsPerBlock).rows.filter(r=>r.split==="validation");
    return selectionPool.map(r=>({seed,key:r.key,...metrics(sample,core,r.params)}));
  });
  const baseValidation=validations.find(v=>v.key===key(baseline));
  const better=validations.filter(v=>v.coverage>=baseValidation.coverage&&
    ((baseValidation.unknownRatio-v.unknownRatio)>=config.minUnknownRatioImprovement||
      ((baseValidation.detour-v.detour)>=config.minDetourImprovement&&v.unknownRatio<=baseValidation.unknownRatio)));
  const preferred=better.sort(rank).find(v=>config.repeatSeeds.every(seed=>{
    const a=repeated.find(r=>r.seed===seed&&r.key===v.key);
    const b=repeated.find(r=>r.seed===seed&&r.key===key(baseline));
    return a.coverage>=b.coverage&&a.unknownRatio<=b.unknownRatio&&a.detour<=b.detour;
  }));
  const finalParams=preferred?.params??baseline;
  const frontier=pareto(rows);
  const identify={alpha:new Set(rows.filter(r=>r.params.gamma===0).map(r=>r.fingerprint)).size,
    outcomePatterns:new Set(rows.map(r=>r.fingerprint)).size,
    beta:"constant M=0 on the admitted graph",gamma:"observational burden proxy; no accessibility labels",
    entrances:"no real same-place multi-entrance evidence",q:"evidence priority evaluated separately"};
  csv("simulation_results.csv",rows.map(({params,violations,failures,...r})=>({...r,...params,
    violations:JSON.stringify(violations),failures:JSON.stringify(failures)})));
  csv("pareto_frontier.csv",frontier.map(r=>({...r.params,stage:r.stage,coverage:r.coverage,
    unknownRatio:r.unknownRatio,detour:r.detour,p95Ms:r.p95Ms,stability:r.stability})));
  json("repeat_validation.json",{top:top.map(r=>r.key),validation:validations,repeated,stopReason,identify});

  const evidence=evaluateEvidence(nodes,edges,diagnostics,config);
  json("connection_evaluation.json",{q:evidence.q,simulations:evidence.simulations});
  const selection={params:finalParams,qWeights:evidence.q.selectedWeights,dataVersion:input.snapshot,seeds:[config.seed,...config.repeatSeeds],
    trainingCount:groups.train.length,validationCount:groups.validation.length,holdoutCount:groups.test.length,
    combinations:rows.length,selection:preferred?"validation and 3 repeated validation samples favor candidate":"retained phase4 balanced baseline",
    policy:{coverage:"no degradation",unknownRatioImprovement:config.minUnknownRatioImprovement,
      detourImprovementIfNoUnknownRegression:config.minDetourImprovement,hardViolations:0,
      note:"Timing is shown on Pareto frontier but does not settle noisy ties in policy."},
    improvements:{validationCoverage:(preferred??baseValidation).coverage-baseValidation.coverage,
      validationUnknownRatio:(preferred??baseValidation).unknownRatio-baseValidation.unknownRatio,
      validationDetour:(preferred??baseValidation).detour-baseValidation.detour},unidentified:identify};
  json("best_parameters.json",selection);

  // All selection, including repeated validation, is finished before scoring test OD.
  const final=metrics(groups.test,core,finalParams,true);
  const holdoutBase=metrics(groups.test,core,baseline,true);
  const expandedResult=expanded===core?final:metrics(groups.test,expanded,finalParams,true);
  const normal=metrics(groups.test,walk,baseline);
  const verified=metrics(groups.test,createRoutingModel(nodes,edges,"verified"),baseline);
  const comparisons=comparisonBase.map(label=>({label,...metrics(groups.test,label==="phase55_graph"?walk:core,
    {...baseline,alpha:["distance","phase55_graph"].includes(label)?0:label==="phase4_uncertainty_minimized"?16:1})}));
  comparisons.push({label:"multi_entrance",...metrics(groups.test,core,{...baseline,maxSnapCandidates:8})},
    {label:"expanded_cost",...metrics(groups.test,core,preferred?.params??top[0].params)},
    {label:"selected",...metrics(groups.test,core,finalParams)});
  csv("parameter_comparison.csv",comparisons.map(({violations,failures,...r})=>({...r,
    violations:JSON.stringify(violations),failures:JSON.stringify(failures)})));
  
  const ablated={U:{...finalParams,alpha:0},M:{...finalParams,beta:0},X:{...finalParams,gamma:0},
    multiEntrance:{...finalParams,maxSnapCandidates:1},detourLimit:{...finalParams,delta:null}};
  json("ablation_results.json",{
    ...Object.fromEntries(Object.entries(ablated).map(([name,p])=>[name,metrics(groups.test,core,p)])),
    expansion:{without:final.coverage,with:expandedResult.coverage,addedEdges:tier2.additions.length}
  });
  const neighbors=names.flatMap(name=>{
    const i=space[name].indexOf(finalParams[name]);
    return space[name].filter((n,j)=>i<0?j===0||j===2:Math.abs(i-j)===1).map(value=>({name,value}));
  });
  json("sensitivity_analysis.json",neighbors.map(({name,value})=>{
    const result=metrics(groups.test,core,{...finalParams,[name]:value},true);
    const {results,...rest}=result;
    return {name,value,...rest,samePathRatio:rate(results.filter((r,i)=>signature(r)===signature(final.results[i])).length,results.length)};
  }));
  const shuffledBlocks=[...new Set(groups.test.map(r=>r.block))];
  const blocks=shuffledBlocks.map(block=>groups.test.map((r,i)=>r.block===block?i:-1).filter(i=>i>=0));
  const bootstrapRandom=rng(config.seed+1);
  const samples=Array.from({length:500},()=>{
    const indices=blocks.flatMap(()=>blocks[Math.floor(bootstrapRandom()*blocks.length)]);
    return mean(indices.map(i=>Number(!final.results[i].reason)-Number(!holdoutBase.results[i].reason)));
  });
  const pathOverlap=Object.fromEntries(["train","validation"].map(split=>{
    const earlier=metrics(groups[split],core,finalParams,true);
    const used=new Set(earlier.results.flatMap(r=>r.edgeIds??[]));
    const test=new Set(final.results.flatMap(r=>r.edgeIds??[]));
    return [split,{uniqueTrainingOrValidationEdges:used.size,uniqueHoldoutEdges:test.size,shared:[...test].filter(e=>used.has(e)).length}];
  }));
  let aStarCompared=0;
  const dijkstraTimes=[],aStarTimes=[];
  for(const row of groups.test){
    const d=core.compute(row,finalParams),a=core.compute(row,finalParams,{aStar:true});
    assert.equal(d.reason,a.reason);
    if(!d.reason){
      assert(Math.abs(d.cost-a.cost)<1e-7);
      dijkstraTimes.push(d.ms);
      aStarTimes.push(a.ms);
      aStarCompared++;
    }
  }
  json("final_holdout_results.json",{selected:final,baseline:holdoutBase,expanded:expandedResult,normal,verified,
    pathOverlap,aStarCompared,algorithms:{successfulPairs:aStarCompared,dijkstraMeanMs:mean(dijkstraTimes),
      aStarMeanMs:mean(aStarTimes),dijkstraP95Ms:quantile(dijkstraTimes,.95),aStarP95Ms:quantile(aStarTimes,.95)},
    spatialBootstrap:{blocks:blocks.length,resamples:samples.length,
      metric:"paired difference of routing coverage only",ci95:[quantile(samples,.025),quantile(samples,.975)]}});
  const fixedPairs=[["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
    ["D","yonsei","sogang"],["E","yonsei","ewha"]];
  const exact=(id,from,to)=>({id,from,to,fromPosition:nodes.get(from)?.position,toPosition:nodes.get(to)?.position});
  const oldGraph={points:[...nodes.values()].map(n=>({...n,kind:"node"})),edges};
  const bench=[];
  for(const [id,origin,destination] of fixedPairs) {
    const a=prior.landmarks[origin],b=prior.landmarks[destination];
    const row={...exact(id,a.node,b.node),fromPosition:a.reference.position,toPosition:b.reference.position};
    const start=performance.now();
    const existing=planRoute(oldGraph,row.from??"unmapped",row.to??"unmapped");
    const legacy={distance:existing.primary?.distance??null,reason:existing.reason??null,ms:performance.now()-start,
      edgeIds:existing.primary?.segments.map(s=>s.id)??[]};
    const prior55=priorRoutes.tested.find(r=>r.id===id&&r.mode==="normal");
    const multi=walk.compute(row,baseline);
    const optimum=await stagedRoute(row,finalParams,{core:walk,expanded:walkExpanded},undefined,diagnostics);
    const wheelchair=core.compute(row,finalParams,{details:true});
    const expandedWalk=walkExpanded.compute(row,baseline);
    assert.equal(legacy.distance,prior55.distance);
    assert.deepEqual(legacy.edgeIds,prior55.edgeIds);
    bench.push({id,origin,destination,prior55,legacy,multi,expandedWalk,
      external:"unmeasured (no live provider)",optimum,wheelchair,
      changeReason:legacy.reason?"official endpoint has no admitted OSM node":"shared OSM IDs unchanged",
      verification:legacy.reason?"unresolved":"OSM topology; no field accessibility verification"});
  }
  const campusRow=exact("campus","4421562840","4421552537");
  const campus=walk.compute(campusRow,{...baseline,alpha:0});
  assert.equal(campus.distance,18.666677);
  assert.deepEqual(campus.edgeIds,priorRoutes.regression.campus.edgeIds);

  // Explicitly marked synthetic alternative entrances exercising removal of the preferred entry.
  const mk=(id,i)=>[id,{id,position:[126+i*.0001,37],component:1,type:"entrance",tags:{}}];
  const fixtureNodes=new Map([mk("a",0),mk("b",1),mk("d",2)]);
  const e=(id,from,to,distance)=>({id,from,to,distance,highway:"footway",access:"yes",walkingAdmission:"permitted",
    wheelchair:true,slope:1,tags:{},source:"fixture"});
  const fixtureModel=createRoutingModel(fixtureNodes,[e("x","b","d",10)],"walk");
  const fixtureOD={id:"entrance-hidden",fromEntrances:[{id:"a",priority:3,distance:0,source:"fixture audit"},{id:"b",priority:1,distance:5,source:"fixture audit"}],to:"d"};
  const single=fixtureModel.compute(fixtureOD,baseline);
  const multiple=fixtureModel.compute(fixtureOD,{...baseline,maxSnapCandidates:3});
  assert(single.reason&&!multiple.reason);
  const provider=createFixtureWalkingProvider({distanceM:25,durationSeconds:30,coordinates:[[126,37],[126.0002,37]]});
  const external=await externalWalkingCandidate([126,37],[126.0002,37],provider);
  assert.equal(external?.verification,"unverified");
  json("tier_fixtures.json",{multiEntranceMask:{single,multiple,synthetic:true},external,
    liveCoverage:null});
  json("route_coverage_comparison.json",{input:input.measured,core:final.coverage,expanded:expandedResult.coverage,
    external:null,normal:normal.coverage,verifiedOSMWheelchair:verified.coverage,fieldAccessibility:null,
    tier2Audit:tier2,campus,bench});
  const rankedById=new Map(evidence.rankedCandidates.map(f=>[f.id,f]));
  json("unresolved_connections.geojson",{type:"FeatureCollection",attribution:"© OpenStreetMap contributors, ODbL",
    features:diagnostics.filter(f=>f.properties.status!=="verified_connection").map(f=>rankedById.get(f.id)??f)});
  json("optimizer_summary.json",{selection,distribution,final:{coverage:final.coverage,normal:normal.coverage,
    unknownRatio:final.unknownRatio,detour:final.detour,p95Ms:final.p95Ms,meanMs:final.meanMs,rssBytes:final.rssBytes,
    verifiedOSMWheelchair:verified.coverage},frontier:frontier.length,stopReason,tier2Count:tier2.additions.length,
    aStarCompared,bench:bench.map(r=>({id:r.id,distance:r.legacy.distance,reason:r.legacy.reason})),pathOverlap});
  console.log("holdout",final.found+"/"+groups.test.length,"walk",normal.found+"/"+groups.test.length,
    "recommendation",selection.selection);
}

if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  fs.mkdirSync(output,{recursive:true});
  json("run_status.json",{status:"running"});
  try {
    await main();
    json("run_status.json",{status:"complete"});
  } catch(error) {
    json("run_status.json",{status:"failed",error:String(error)});
    throw error;
  }
}
