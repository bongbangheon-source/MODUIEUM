import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExternalRoute } from "./external-providers";

const pairs:Record<string,string>={
  "phase7:yonsei|phase7:sinchon":"A",
  "phase7:sinchon|phase7:ewha":"B",
  "phase7:sinchon|phase7:sogang":"C",
  "phase7:yonsei|phase7:sogang":"D",
  "phase7:yonsei|phase7:ewha":"E",
};
type Recorded = {odId:string; profile:"walk"|"wheelchair";item:{route:ExternalRoute}};
let pending:Promise<Recorded[]>|undefined;

export async function recordedLandmarkRoutes(from:string,to:string,profile:"walk"|"wheelchair") {
  const id=pairs[from+"|"+to];
  if(!id)return [];
  pending??=readFile(join(process.cwd(),"data","phase1","sinchon-expansion","phase7","route_candidate_validation.json"),"utf8")
    .then(text=>(JSON.parse(text) as {validated:Recorded[]}).validated).catch(()=>[]);
  return (await pending).filter(row=>row.odId===id&&row.profile===profile).map(row=>row.item.route);
}
