[out:json][timeout:90][bbox:37.5465,126.9225,37.5805,126.9540];
// Collection candidates only. Do not treat all ways or POIs as walkable.
(
  way["highway"~"^(footway|path|steps|pedestrian|living_street|service|residential|unclassified|tertiary|secondary|primary|track|corridor|elevator)$"];
  way["highway"]["sidewalk"];
  way["highway"]["foot"];
  node["highway"~"^(crossing|elevator)$"];
  node["railway"="subway_entrance"];
  node["entrance"];
  node["barrier"];
  node["kerb"];
  relation["type"="restriction"];
);
out meta geom;
