import {externalDistance} from "./external-validation.ts";
import type {DisplayLastMeter, EndpointType, RouteEndpoint} from "./external-route-types";
import type {Edge,Point,Position,Tags} from "./network";
import {checkPassage,factsFromEdge} from "./route-accessibility.ts";
import type {Options} from "./routing";

const pedestrian=new Set(["footway","path","pedestrian","sidewalk","living_street","track"]);
const separated=(tags:Tags={})=>
  ["bridge","tunnel","indoor"].some(key=>!!tags[key]&&tags[key]!=="no")||
  Boolean(tags.level&&tags.level!=="0"||tags.layer&&tags.layer!=="0");
const entrance=(p:Point)=>Boolean(p.tags?.entrance||p.tags?.railway==="subway_entrance"||p.tags?.barrier);
type Projection={edgeId:string;fraction:number};
type SnapChoice={node:Point;meters:number;edgeIds:string[];projection?:Projection};
const cellSize=.001;
const indexes=new WeakMap<readonly Edge[],Map<string,Edge[]>>();
export function indexedOutdoorEdges(edges:readonly Edge[],points:ReadonlyMap<string,Point>,position:Position,meters=35) {
  const cell=(x:number)=>Math.floor(x/cellSize);
  let index=indexes.get(edges);
  if(!index){
    index=new Map();
    for(const edge of edges){
      if(!pedestrian.has(edge.highway)||separated(edge.tags))continue;
      const a=points.get(edge.from)?.position,b=points.get(edge.to)?.position;
      if(!a||!b)continue;
      for(let x=cell(Math.min(a[0],b[0]));x<=cell(Math.max(a[0],b[0]));x++)
        for(let y=cell(Math.min(a[1],b[1]));y<=cell(Math.max(a[1],b[1]));y++){
          const key=x+":"+y, bucket=index.get(key);
          if(bucket)bucket.push(edge);else index.set(key,[edge]);
        }
    }
    indexes.set(edges,index);
  }
  const margin=meters/80_000;
  const result=new Map<string,Edge>();
  for(let x=cell(position[0]-margin);x<=cell(position[0]+margin);x++)
    for(let y=cell(position[1]-margin);y<=cell(position[1]+margin);y++)
      for(const edge of index.get(x+":"+y)??[])result.set(edge.id,edge);
  return result;
}
function project(point:Position,a:Position,b:Position) {
  const scale=Math.cos(point[1]*Math.PI/180);
  const x=(b[0]-a[0])*scale,y=b[1]-a[1],length=x*x+y*y;
  const raw=length?((point[0]-a[0])*scale*x+(point[1]-a[1])*y)/length:0;
  const fraction=Number(Math.max(0,Math.min(1,raw)).toFixed(10));
  const position:Position=[a[0]+fraction*(b[0]-a[0]),a[1]+fraction*(b[1]-a[1])];
  return {fraction,position,meters:externalDistance(point,position)};
}
export const experimentalConnectorLimit=12;

export function allowsExperimentalConnector(entranceTags:Tags|undefined,from:Position,to:Position,
  obstacles:readonly [Position,Position][],barriers:readonly Position[]) {
  const meters=externalDistance(from,to);
  if(!entranceTags?.entrance||entranceTags.entrance==="no"||entranceTags.barrier||separated(entranceTags)||
    meters<=0.05||meters>experimentalConnectorLimit)return false;
  if(barriers.some(point=>project(point,from,to).meters<=2))return false;
  const overlaps=(a:number,b:number,c:number,d:number)=>
    Math.min(a,b)<=Math.max(c,d)&&Math.min(c,d)<=Math.max(a,b);
  const side=(a:Position,b:Position,c:Position)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  return !obstacles.some(([a,b])=>overlaps(from[0],to[0],a[0],b[0])&&overlaps(from[1],to[1],a[1],b[1])&&
    side(from,to,a)*side(from,to,b)<=0&&side(a,b,from)*side(a,b,to)<=0);
}
export const endpointTypes=["OUTDOOR_POINT","PLACE_APPROACH","FACILITY_ENTRANCE","INDOOR_DESTINATION","TRANSIT_ACCESS"] as const;
export function endpointType(endpoint:RouteEndpoint):EndpointType {
  return endpoint.type??(endpoint.placeId?.startsWith("phase8:")?"INDOOR_DESTINATION":
    ["phase7:sinchon","phase7:ewha"].includes(endpoint.placeId??"")?"TRANSIT_ACCESS":
    endpoint.entranceId?"FACILITY_ENTRANCE":endpoint.placeId==="phase7:sogang"?"FACILITY_ENTRANCE":
    endpoint.placeId?"PLACE_APPROACH":"OUTDOOR_POINT");
}

export function outdoorCandidates(position:Position,edges:ReadonlyMap<string,Edge>,points:ReadonlyMap<string,Point>,
  options:Options,maxMeters=35,limit=3) {
  const choices=new Map<string,SnapChoice>();
  for(const edge of edges.values()){
    if(!pedestrian.has(edge.highway)||separated(edge.tags)||edge.status==="rejected"||
      ["prohibited","restricted","conditional_review"].includes(edge.access))continue;
    const a=points.get(edge.from),b=points.get(edge.to);
    if(!a||!b)continue;
    const nearby=[a,b].filter(node=>!entrance(node)&&!separated(node.tags)&&node.kind==="node")
      .map(node=>({node,meters:externalDistance(position,node.position)})).filter(x=>x.meters<=maxMeters);
    const projection=project(position,a.position,b.position);
    const canProject=projection.fraction>0&&projection.fraction<1&&projection.meters<=maxMeters&&
      !entrance(a)&&!entrance(b)&&!separated(a.tags)&&!separated(b.tags)&&
      !edge.tags["oneway:foot:conditional"]&&edge.tags.footway!=="crossing"&&!edge.tags.crossing;
    if((!nearby.length&&!canProject)||checkPassage(factsFromEdge(edge,[a.tags??{},b.tags??{}]),{
      ...options,avoidSteps:options.allowSteps===false}).failed.length)continue;
    if(canProject){
      const id=`projection:${edge.id}:${projection.fraction}`;
      choices.set(id,{node:{id,position:projection.position,kind:"node",name:"OSM 보행 간선 위 계산점",source:edge.source},
        meters:projection.meters,edgeIds:[edge.id],projection:{edgeId:edge.id,fraction:projection.fraction}});
    }
    for(const {node,meters} of nearby){
      const existing=choices.get(node.id);
      if(existing)existing.edgeIds.push(edge.id);
      else choices.set(node.id,{node,meters,edgeIds:[edge.id]});
    }
  }
  const sorted=[...choices.values()].sort((a,b)=>a.meters-b.meters||a.node.id.localeCompare(b.node.id));
  const exact=sorted.filter(item=>item.meters<.01);
  const selected:typeof sorted=[];
  for(const item of exact.length?exact:sorted){
    if(limit>3&&!exact.length&&selected.some(other=>externalDistance(other.node.position,item.node.position)<12))continue;
    selected.push(item);
    if(selected.length===limit)break;
  }
  return selected.map(item=>({...item,documented:exact.length===1&&item.meters<.01}));
}

type Snap=ReturnType<typeof outdoorCandidates>[number];
export function splitProjectedEdges<T extends {points:Point[];edges:Edge[]}>(graph:T,snaps:Snap[]):T {
  const byEdge=new Map<string,Map<string,Snap>>();
  for(const snap of snaps){
    if(!snap.projection)continue;
    const group=byEdge.get(snap.projection.edgeId)??new Map();
    group.set(snap.node.id,snap);
    byEdge.set(snap.projection.edgeId,group);
  }
  if(!byEdge.size)return graph;
  const points=[...graph.points];
  const edges=graph.edges.flatMap(edge=>{
    const group=byEdge.get(edge.id);
    if(!group)return [edge];
    const middle=[...group.values()].sort((a,b)=>a.projection!.fraction-b.projection!.fraction);
    points.push(...middle.map(item=>item.node));
    const divisions=[{id:edge.from,fraction:0},...middle.map(item=>({id:item.node.id,fraction:item.projection!.fraction})),{id:edge.to,fraction:1}];
    return divisions.slice(1).map(({id,fraction},i)=>({...edge,id:`${edge.id}:split:${i}`,
      parentEdgeId:edge.id,from:divisions[i].id,to:id,distance:edge.distance*(fraction-divisions[i].fraction)}));
  });
  return {...graph,points,edges};
}
export function outdoorLastMeter(request:RouteEndpoint,snap:Snap|undefined,providerSnap?:Position|null):DisplayLastMeter {
  const documented=snap?.documented&&(!providerSnap||externalDistance(providerSnap,snap.node.position)<.25);
  return {status:documented?"verified_osm_topology":snap?"candidate_connection":"unknown",
    representativePoint:request.position,entrancePoint:null,providerSnappedPoint:providerSnap??null,
    connectedGraphNodeId:snap?.node.id??null,entranceToSnapMeters:null,graphPoint:snap?.node.position??null,
    requestedToGraphMeters:snap?.meters??null};
}

export function movementStatus(origin:DisplayLastMeter,destination:DisplayLastMeter,approachOnly:boolean) {
  if(approachOnly)return "approach_only";
  const documented=(m:DisplayLastMeter)=>["verified_osm_topology","authoritative_mapped_connection",
    "field_verified_connection"].includes(m.status);
  return documented(origin)&&documented(destination)?"complete_connected":"endpoint_unverified";
}
