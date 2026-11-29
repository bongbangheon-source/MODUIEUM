import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {loadInputs} from "./optimize_sinchon_routing.mjs";
import {auditTier2,createRoutingModel,stagedRoute,validateParameters} from "./phase6_routes.mjs";
import {createOpenRouteServiceProvider} from "./phase6_external.mjs";

const aliases={
  yonsei:["연세대 정문","연세대학교 정문","Yonsei main gate"],
  sinchon:["신촌역 3번 출구","신촌역","Sinchon Line 2 exit 3"],
  ewha:["이대역 1번 출구","이대역","Ewha Line 2 exit 1"],
  sogang:["서강대 정문","서강대학교 정문","Sogang main gate"],
  yonseiro:["스타광장","연세로 스타광장"],
};
const normalize=s=>s.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
export function findPlace(label,nodes,landmarks) {
  const query=normalize(label);
  const key=Object.keys(aliases).find(name=>[name,...aliases[name]].some(alias=>normalize(alias)===query));
  const mark=landmarks[key]??Object.entries(landmarks).find(([name,item])=>name in aliases&&
    item.reference.id&&query===normalize(item.reference.id))?.[1];
  if(mark)return {id:mark.node,position:mark.reference.position,
    entrances:mark.node?[{id:mark.node,source:"OSM "+mark.node,priority:2,distance:0}]:[],
    provenance:mark.reference.source??"OSM landmark"};
  const node=nodes.get(label.trim());
  if(node)return {id:node.id,position:node.position,
    entrances:[{id:node.id,source:"OSM "+node.id,priority:1,distance:0}],provenance:"OSM node"};
  return null;
}

if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [origin,destination,mode="walk",...flags]=process.argv.slice(2);
  if(!origin||!destination||!["walk","no_steps","wheelchair","verified"].includes(mode)||
      flags.some(flag=>flag!=="--external")) {
    console.error("Usage: node scripts/phase6_route_cli.mjs <origin> <destination> [walk|no_steps|wheelchair|verified] [--external]");
    process.exitCode=1;
  }else {
    const input=loadInputs();
    const start=findPlace(origin,input.nodes,input.prior.landmarks);
    const end=findPlace(destination,input.nodes,input.prior.landmarks);
    if(!start||!end){
      console.log(JSON.stringify({tier:4,reason:"unknown_place",originFound:!!start,destinationFound:!!end}));
    }else {
      const selected=JSON.parse(fs.readFileSync(new URL("../data/phase1/sinchon-expansion/phase6/best_parameters.json",import.meta.url),"utf8"));
      const params=validateParameters(selected.params);
      const core=createRoutingModel(input.nodes,input.edges,mode);
      const extension=auditTier2(input.nodes,input.edges,input.ways).additions;
      const expanded=extension.length?createRoutingModel(input.nodes,[...input.edges,...extension],mode,false):core;
      const row={id:"interactive",from:start.id,to:end.id,fromPosition:start.position,toPosition:end.position,
        fromEntrances:start.entrances,toEntrances:end.entrances};
      const provider=flags.includes("--external")&&mode!=="verified"?createOpenRouteServiceProvider():undefined;
      const result=await stagedRoute(row,params,{core,expanded},provider,input.diagnostics);
      console.log(JSON.stringify({...result,mode,originEvidence:start.provenance,destinationEvidence:end.provenance,
        wheelchairAccess:result.local?(result.local.unknownRatio>0?"partly_or_entirely_unknown":
          mode==="verified"?"declared_in_osm":"see_route_evidence"):result.external?.wheelchairAccess??"unresolved",
        fieldVerified:false},null,2));
    }
  }
}
