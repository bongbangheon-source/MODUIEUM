import { searchSeoulFacilities } from "../../phase9-accessibility-data";
import { CENTER } from "../../network";
import type { Place } from "../../places";
import {placeTerm} from "../../places";
import {matchPhase7Landmarks} from "../../phase7-landmarks";
import {parseSearchCenter,sortPlaceMatches} from "../../place-search-quality";
import catalog from "../../../data/phase1/sinchon-expansion/phase14/search_catalog.json";

type Document = { id?:string; place_name?:string; road_address_name?:string; address_name?:string; x:string; y:string; category_name?:string };

export async function GET(request:Request) {
  const params=new URL(request.url).searchParams;
  const input=params.get("q")?.trim()??"";
  const category=params.get("category")?.trim()??"";
  const center=parseSearchCenter(params);
  if (input.length>100||category.length>30||!center&&(params.has("lng")||params.has("lat")))
    return Response.json({error:"장소 검색 조건이 올바르지 않습니다."},{status:400});
  const publicFacilities=await searchSeoulFacilities(input||category);
  const term=placeTerm(input||category);
  const local:Place[]=params.get("facility")==="listed"?publicFacilities:[...matchPhase7Landmarks(input||category),
    ...(catalog.places as Place[]).filter(place=>(term||center)&&
      placeTerm([place.name,place.category,place.address].join(" ")).includes(term)),...publicFacilities];
  const quality=(places:Place[],status:"local"|"combined"|"provider_unavailable")=>Response.json({
    places:sortPlaceMatches(places,input,category,center),status},
    {headers:{"Cache-Control":"no-store"}});
  if(params.get("source")==="local"||params.get("facility")==="listed")return quality(local,"local");
  const key=process.env.KAKAO_REST_API_KEY?.trim();
  if(!key)return quality(local,"provider_unavailable");
  const query=input||category||"연세대학교";
  const headers={Authorization:"KakaoAK "+key};
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(6500)]);
  const addressSearch=Boolean(input&&/\d/.test(input)&&/[가-힣]/.test(input));
  async function search(kind:"keyword"|"address") {
    const url=new URL("https://dapi.kakao.com/v2/local/search/"+kind+".json");
    url.search=new URLSearchParams(kind==="keyword"?
      {query,x:String((center??CENTER)[0]),y:String((center??CENTER)[1]),radius:"2000",size:"15"}:{query,size:"8"}).toString();
    const res=await fetch(url,{headers,signal,redirect:"error",...(input?{cache:"no-store" as const}:{next:{revalidate:3600}})});
    if (!res.ok) throw Error();
    const payload:{documents:Document[]}=await res.json();
    return payload.documents.flatMap((doc):Place[]=>{
      const x=Number(doc.x),y=Number(doc.y);
      const address=doc.road_address_name||doc.address_name;
      const name=doc.place_name||address;
      if (!name||!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x-CENTER[0])>.032||Math.abs(y-CENTER[1])>.026) return [];
      return [{id:"kakao:"+kind+":"+(doc.id??name),name,address,category:doc.category_name?.split(">").at(-1)?.trim(),position:[x,y],source:"카카오맵"}];
    });
  }
  try {
    const results=await Promise.allSettled([search("keyword"),...(addressSearch?[search("address")]:[])]);
    if (!results.some(result=>result.status==="fulfilled")) throw Error();
    const places=results.flatMap(result=>result.status==="fulfilled"?result.value:[]);
    return quality([...places,...local],"combined");
  } catch {
    return quality(local,"provider_unavailable");
  }
}
