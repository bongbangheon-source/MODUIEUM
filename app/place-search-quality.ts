import {placeTerm,type Place} from "./places.ts";
import type {Position} from "./network";
import {externalDistance} from "./external-validation.ts";

export function parseSearchCenter(params:URLSearchParams):Position|null {
  if(!params.has("lng")&&!params.has("lat"))return null;
  const x=params.get("lng"),y=params.get("lat");
  if(!x?.trim()||!y?.trim())return null;
  const lng=Number(x),lat=Number(y);
  return lng>=126.89&&lng<=126.99&&lat>=37.52&&lat<=37.61?[lng,lat]:null;
}
export function sortPlaceMatches(places:Place[],query:string,category:string,center:Position|null) {
  const term=placeTerm(query),kind=placeTerm(category);
  const score=(place:Place)=>{
    const name=placeTerm(place.name),address=placeTerm(place.address??"");
    return name===term||address===term?0:name.startsWith(term)||address.startsWith(term)?1:2;
  };
  const seen=new Set<string>(),aliases=new Set<string>();
  return places.filter(place=>!kind||placeTerm(place.category??"").includes(kind))
    .map((place,index)=>({place,index,distance:center?externalDistance(center,place.position):0}))
    .filter(x=>!center||x.distance<=2000)
    .sort((a,b)=>score(a.place)-score(b.place)||a.distance-b.distance||a.index-b.index)
    .flatMap(({place})=>{
      const key=place.address?[placeTerm(place.name),placeTerm(place.address),...place.position.map(x=>x.toFixed(5))].join("|"):null;
      if(seen.has(place.id)||key&&aliases.has(key))return [];
      seen.add(place.id);
      if(key)aliases.add(key);
      return [place];
    }).slice(0,25);
}