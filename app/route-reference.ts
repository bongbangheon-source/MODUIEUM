import type { Position } from "./network";
import type { ExternalSearchResponse } from "./external-route-types";

export function routeReference(origin:Position,destination:Position,diagnostics?:ExternalSearchResponse["diagnostics"]) {
  const sections:Position[][]=[];
  const gaps:Position[][]=[];
  let current=origin;
  const connect=(next:Position)=>{
    if(current[0]!==next[0]||current[1]!==next[1])gaps.push([current,next]);
  };
  for(const section of [diagnostics?.originPartial,diagnostics?.destinationPartial]){
    if(!section||section.length<2)continue;
    connect(section[0]);
    sections.push(section);
    current=section[section.length-1];
  }
  connect(destination);
  return {sections,gaps};
}
