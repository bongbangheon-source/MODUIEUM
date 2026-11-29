import fs from "node:fs";
import nextEnv from "@next/env";
import {setTimeout as sleep} from "node:timers/promises";
import {requestExternal} from "../app/external-providers.ts";

const base=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const landmarks=JSON.parse(fs.readFileSync(new URL("phase5_5/network_validation.json",base),"utf8")).landmarks;
const pairs=[["A","yonsei","sinchon"],["B","sinchon","ewha"],["C","sinchon","sogang"],
  ["D","yonsei","sogang"],["E","yonsei","ewha"]];
const publicDemo=process.argv.includes("--fossgis-demo");
if(!publicDemo&&!process.argv.includes("--configured")) {
  console.error("Use --configured for your services, or --fossgis-demo for the bounded official demo audit.");
  process.exitCode=1;
}else{
  if(!publicDemo)nextEnv.loadEnvConfig(process.cwd(),true);
  const folder=new URL("phase7/live/",base);
  fs.mkdirSync(folder,{recursive:true});
  const file=new URL("provider_calls.json",folder);
  const partial=new URL("provider_calls.in-progress.json",folder);
  const results=[];
  for(const [id,from,to] of pairs){
    const origin=landmarks[from].reference.position,destination=landmarks[to].reference.position;
    for(const provider of ["ors","valhalla"]){
      for(const profile of ["walk","wheelchair"]){
        const result=await requestExternal(provider,profile,origin,destination,{
          ...(publicDemo?{orsApiKey:"",valhallaBaseUrl:"https://valhalla1.openstreetmap.de",valhallaClientId:"moduieum-local-phase7-audit"}:{}),
          cacheTtlMs:0,maxConcurrent:1,retries:0,timeoutMs:8000,alternatives:1,
        });
        const {routes,...record}=result;
        const saved=routes.map(route=>({...route,rawResponseReference:route.rawResponseReference??
          `live/provider_calls.json#${id}/${provider}/${profile}`}));
        results.push({id,origin,destination,...record,routes:saved});
        fs.writeFileSync(partial,JSON.stringify(results,null,2)+"\n","utf8");
        console.log(id,provider,profile,result.status,result.httpStatus??"-",saved.length);
        if(result.attempted)await sleep(1250);
      }
    }
  }
  if(results.some(row=>row.status==="ok"))fs.renameSync(partial,file);
  else {
    fs.renameSync(partial,new URL("provider_calls.unsuccessful.json",folder));
    console.log("No successful provider response; prior live response file preserved.");
  }
}
