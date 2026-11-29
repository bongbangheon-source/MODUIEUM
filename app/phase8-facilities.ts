import type { Position } from "./network";
import type { Place } from "./places";

// Separate entrance nodes carry the same named facility and floor in the expanded OSM source.
export const phase8Facilities = [
  {id:"phase8:gn2",name:"GN관 2층",level:"2",entrances:[
    {id:"5317378327",position:[126.9398834,37.5505267]},
    {id:"5317378329",position:[126.9394343,37.5503345]}]},
  {id:"phase8:science-b1",name:"과학관 지하 1층",level:"-1",entrances:[
    {id:"13227209317",position:[126.9348662,37.5637789]},
    {id:"13249000596",position:[126.9355098,37.5640501]}]},
  {id:"phase8:advanced-1",name:"첨단관 1층",level:"1",entrances:[
    {id:"13697627797",position:[126.9339766,37.5633126]},
    {id:"13697627800",position:[126.9341537,37.5630959]}]},
] satisfies {id:string; name:string; level:string; entrances:{id:string;position:Position}[]}[];

export const phase8FacilityChoices:Place[]=phase8Facilities.map(facility=>({
  id:facility.id,name:facility.name+" 출입구",position:facility.entrances[0].position,source:"OpenStreetMap",
}));
