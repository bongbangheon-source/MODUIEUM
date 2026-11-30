import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Edge, Point, Position, Tags } from "./network";
import { auditTier2, prohibited } from "../scripts/phase6_routes.mjs";
import { createExternalGraphIndex, externalDistance } from "./external-validation";
import { phase7Landmarks } from "./phase7-landmarks";

type NodeFeature = { id:string; geometry:{coordinates:Position}; properties:{ source:string; tags:Tags } };
type EdgeFeature = { id:string; geometry:{coordinates:Position[]}; properties:{
  from_node_id:number;to_node_id:number;highway:string;distance_m:number;pedestrian_access:string;
  wheelchair:string;slope:string|number;osm_tags:Tags;source:string;verification_status:string;
}};
type OsmElement={id:number;type:string;nodes?:number[];geometry?:{lon:number;lat:number}[];tags?:Tags};
function edgeFrom(feature:EdgeFeature): Edge {
  const p=feature.properties;
  return {id:feature.id,from:String(p.from_node_id),to:String(p.to_node_id),highway:p.highway,
    distance:p.distance_m,access:p.pedestrian_access,wheelchair:p.wheelchair==="yes"?true:p.wheelchair==="no"?false:null,
    slope:p.slope==="unknown"?null:p.slope,tags:p.osm_tags,source:p.source,status:p.verification_status};
}
async function build() {
  const at = (...segments:string[])=>join(process.cwd(),"data","phase1","sinchon-expansion",...segments);
  const [nodeText,edgeText,rawText]=await Promise.all([
    readFile(at("phase5_5","pedestrian_nodes.geojson"),"utf8"),readFile(at("phase5_5","pedestrian_edges.geojson"),"utf8"),
    readFile(at("sinchon_osm_expanded.json"),"utf8"),
  ]);
  const points:Point[]=(JSON.parse(nodeText).features as NodeFeature[]).map(({id,geometry,properties})=>({
    id, position:geometry.coordinates, kind:"node", name:"OSM "+id, source:properties.source,tags:properties.tags,
  }));
  const byNode=new Map(points.map(p=>[p.id,p]));
  const edges=(JSON.parse(edgeText).features as EdgeFeature[]).map(edgeFrom);
  const forMatching=new Map(byNode);
  const elements=(JSON.parse(rawText).elements as OsmElement[]);
  const rawTags=new Map(elements.filter(e=>e.type==="node").map(e=>[String(e.id),e.tags??{}]));
  const ways=elements.filter(e=>e.type==="way"&&e.nodes?.length===e.geometry?.length&&e.nodes?.length);
  const connectorObstacles=ways.filter(({tags})=>tags&&(prohibited(tags)||Boolean(tags.barrier&&tags.barrier!=="no")||
    Boolean(tags.railway)||/^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|steps)(_|$)/.test(tags.highway??"")))
    .flatMap(({geometry})=>geometry!.slice(1).map((point,index):[Position,Position]=>[
      [geometry![index].lon,geometry![index].lat],[point.lon,point.lat],
    ]));
  const connectorBarriers=elements.filter(e=>e.type==="node"&&e.tags?.barrier&&e.tags.barrier!=="no")
    .flatMap(e=>{const node=e as OsmElement&{lon?:number;lat?:number};return typeof node.lon==="number"&&typeof node.lat==="number"?[[node.lon,node.lat] as Position]:[];});
  const additions=auditTier2(byNode,edges,ways).additions as Edge[];
  const admitted=new Set([...edges,...additions].map(edge=>edge.id));
  const restrictions:Edge[]=[];
  for(const {id,nodes,geometry,tags} of ways){
    const restricted=prohibited(tags);
    for(let i=0;i<nodes!.length-1;i++){
      const edgeId=id+":"+i,from=String(nodes![i]),to=String(nodes![i+1]);
      if(admitted.has(edgeId)||!(restricted||prohibited(rawTags.get(from))||prohibited(rawTags.get(to))))continue;
      const a:Position=[geometry![i].lon,geometry![i].lat];
      const b:Position=[geometry![i+1].lon,geometry![i+1].lat];
      if(![...a,...b].every(Number.isFinite)||from===to)continue;
      const source="OpenStreetMap · 통행 제한 검토";
      for(const [id,position] of [[from,a],[to,b]] as const){
        if(!forMatching.has(id))forMatching.set(id,{id,kind:"node",name:"OSM "+id,position,tags:rawTags.get(id),source});
      }
      restrictions.push({id:edgeId,from,to,highway:tags?.highway??"unknown",source,
        distance:externalDistance(a,b),wheelchair:null,slope:null,access:"prohibited",tags:tags??{},status:"rejected"});
    }
  }
  const entrances=new Set(phase7Landmarks.flatMap(place=>place.entranceId?[place.entranceId]:[]));
  return {graph:{points,edges},expanded:additions.length?{points,edges:[...edges,...additions]}:null,
    byNode,entrances,connectorObstacles,connectorBarriers,index:createExternalGraphIndex({
    points:[...forMatching.values()],edges:[...edges,...additions,...restrictions],
  })};
}
let pending:ReturnType<typeof build>|undefined;

export function phase7Graph() {
  if(!pending)pending=build().catch(error=>{pending=undefined;throw error;});
  return pending;
}
