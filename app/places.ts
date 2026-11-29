import type { Edge, Point, Position } from "./network";

export type Place = { id:string; name:string; position:Position; source:string; address?:string; category?:string; entranceId?:string; dataUpdatedAt?:string|null; openingHours?:string|null; evidenceNote?:string };
export type PlaceGroup = { place:Place; node:Point; meters:number; alternatives:Place[] };
export const placeTerm = (value:string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g,"").trim();
const distance = (a:Position,b:Position) =>
  Math.hypot((a[0]-b[0])*111_320*Math.cos((a[1]+b[1])*Math.PI/360),(a[1]-b[1])*111_132);

export function groupPlaces(places:Place[],points:Point[],edges:Edge[],maxMeters=100) {
  const accessible = new Set<string>();
  for (const edge of edges) {
    if (edge.status==="rejected" || ["prohibited","restricted","conditional_review"].includes(edge.access)) continue;
    accessible.add(edge.from);accessible.add(edge.to);
  }
  const nodes=points.filter(p=>p.kind==="node"&&accessible.has(p.id));
  const groups=new Map<string,PlaceGroup>();
  const seen=new Set<string>();
  for (const place of places) {
    const key=placeTerm(place.name)+"|"+placeTerm(place.address??"");
    if (seen.has(key)) continue;
    let nearest:Point|undefined;
    let meters=maxMeters;
    for (const node of nodes) {
      const d=distance(place.position,node.position);
      if (d<=meters) {nearest=node;meters=d;}
    }
    if (!nearest) continue;
    seen.add(key);
    const group=groups.get(nearest.id);
    if (group) group.alternatives.push(place);
    else groups.set(nearest.id,{node:nearest,place,meters,alternatives:[]});
  }
  return [...groups.values()];
}

export function namedNetworkPlaces(points:Point[],edges:Edge[]) {
  const places:Place[]=points.filter(p=>p.kind==="building"&&!/^건물 \d+$/.test(p.name)).map(p=>({
    id:p.id,name:p.name,position:p.position,source:p.source,
    address:[p.tags?.["addr:street"],p.tags?.["addr:housenumber"]].filter(Boolean).join(" ")||undefined,
  }));
  const byId=new Map(points.map(point=>[point.id,point]));
  const named=new Map<string,{name:string;points:Point[];source:string}>();
  for (const edge of edges) {
    const name=edge.tags["name:ko"]??edge.tags.name;
    const a=byId.get(edge.from),b=byId.get(edge.to);
    if (!name||!a||!b||edge.status==="rejected"||["prohibited","restricted","conditional_review"].includes(edge.access)) continue;
    const key=placeTerm(name);
    const group=named.get(key)??{name,points:[],source:edge.source};
    group.points.push(a,b);named.set(key,group);
  }
  for (const [key,group] of named) {
    const center:Position=[0,0];
    for (const p of group.points) {center[0]+=p.position[0]/group.points.length;center[1]+=p.position[1]/group.points.length;}
    const representative=group.points.reduce((a,b)=>distance(a.position,center)<=distance(b.position,center)?a:b);
    places.push({id:"osm-name:"+key,name:group.name,position:representative.position,source:"OpenStreetMap"});
  }
  return places;
}
