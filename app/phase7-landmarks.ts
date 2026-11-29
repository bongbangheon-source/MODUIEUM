import { placeTerm, type Place } from "./places.ts";
import { phase8FacilityChoices } from "./phase8-facilities.ts";

// Positions and entrance IDs come from phase5_5/network_validation.json.
export const phase7Landmarks: Place[] = [
  {id:"phase7:yonsei",name:"연세대학교 정문",position:[126.9368064,37.5604517],source:"OpenStreetMap",entranceId:"5799952872"},
  {id:"phase7:sinchon",name:"신촌역 2호선 3번 출구",position:[126.9370061,37.5555878],source:"OpenStreetMap",entranceId:"3404915395"},
  {id:"phase7:ewha",name:"이대역 2호선 1번 출구",position:[126.9456142,37.5568458],source:"OpenStreetMap"},
  {id:"phase7:sogang",name:"서강대학교 정문",position:[126.937925314256,37.5516352233547],source:"기존 장소 근거"},
  {id:"phase7:yonseiro",name:"연세로 스타광장",position:[126.9367833,37.5565333],source:"OpenStreetMap"},
];

const aliases:Record<string,string[]> = {
  "phase7:yonsei":["연세대 정문","연세대"],
  "phase7:sinchon":["신촌역","신촌역 3번 출구"],
  "phase7:ewha":["이대역","이대역 1번 출구"],
  "phase7:sogang":["서강대 정문","서강대"],
  "phase7:yonseiro":["스타광장"],
};
export function matchPhase7Landmarks(query:string,exact=false) {
  const needle=placeTerm(query);
  return [...phase7Landmarks,...phase8FacilityChoices].filter(place=>
    [place.name,place.name.replace(/ 출입구$/,""),...(aliases[place.id]??[])].some(label=>
    exact?placeTerm(label)===needle:placeTerm(label).includes(needle)));
}
