import {readFile} from "node:fs/promises";
import {join} from "node:path";
import type {Attribute, EvidenceSource, Observation} from "./accessibility-evidence";
import {checkPassage, type PassageFacts, type PassageLimits} from "./route-accessibility";

type ArchivedFact=EvidenceSource&{attribute:Attribute;value:string;unit:string|null;rawConflict:boolean};
type ArchivedEvidence={observationsByEdge:Record<string,ArchivedFact[]>};
let pending:Promise<ArchivedEvidence>|undefined;

export async function phase12Evidence() {
  if(process.env.MODUIEUM_PHASE12_EVIDENCE==="off")return {};
  pending??=readFile(join(process.cwd(),"data/phase1/sinchon-expansion/phase12/accessibility_attribute_matching.json"),"utf8")
    .then(raw=>JSON.parse(raw) as ArchivedEvidence)
    .catch((error:NodeJS.ErrnoException)=>{
      pending=undefined;
      if(error.code==="ENOENT")return {observationsByEdge:{}};
      throw error;
    });
  return (await pending).observationsByEdge;
}

export function evaluateArchivedEvidence(original:Observation[], archived:ArchivedFact[], limits:PassageLimits) {
  const observations=[...original];
  for(const {attribute,value,unit,rawConflict: _rawConflict,...source} of archived){
    void _rawConflict;
    observations.push({attribute,value,unit:unit??undefined,source});
  }
  const values=(attribute:Attribute)=>archived.filter(f=>f.attribute===attribute).map(f=>f.value);
  const facts:PassageFacts={slope:values("slope"),width:values("width"),kerb:values("kerb"),
    steps:[...values("steps"),...values("step_count").filter(x=>Number(x)>0).map(()=>true)],
    wheelchair:values("wheelchair")};
  return {observations,failed:archived.length?checkPassage(facts,limits).failed:[]};
}
