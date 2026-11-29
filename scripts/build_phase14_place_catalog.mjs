import fs from "node:fs/promises";
const root=new URL("../data/phase1/sinchon-expansion/",import.meta.url);
const raw=JSON.parse(await fs.readFile(new URL("wheelchair-data/raw/OSM-sinchon-accessibility.overpass.json",root),"utf8"));
if(raw.remark)throw new Error("OSM archive incomplete");
const categories={cafe:"카페",restaurant:"식당",fast_food:"식당",university:"대학교",library:"도서관",
  community_centre:"공공시설",townhall:"공공시설",post_office:"우체국",police:"공공시설",pharmacy:"약국"};
const places=[];
for(const item of raw.elements){
  const tag=item.tags??{};
  const name=tag["name:ko"]??tag.name;
  const category=categories[tag.amenity]??(tag.shop&&tag.shop!=="no"?"상점":null);
  if(!name||!category)continue;
  const point=item.type==="node"?[item.lon,item.lat]:item.center?[item.center.lon,item.center.lat]:null;
  if(!point?.every(Number.isFinite)||point[0]<126.91||point[0]>126.96||point[1]<37.54||point[1]>37.58)continue;
  const address=[tag["addr:street"],tag["addr:housenumber"]].filter(Boolean).join(" ")||undefined;
  places.push({id:"osm:"+item.type+":"+item.id,name,position:point,category,address,source:"OpenStreetMap",
    dataUpdatedAt:item.timestamp??null,openingHours:tag.opening_hours??null});
}
const out=new URL("phase14/",root);
await fs.mkdir(out,{recursive:true});
await fs.writeFile(new URL("search_catalog.json",out),JSON.stringify({snapshotAt:raw.osm3s.timestamp_osm_base,places},null,2)+"\n");
console.log(places.length);