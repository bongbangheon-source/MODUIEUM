[out:json][timeout:35][maxsize:67108864];
(
  nwr[~"^(kerb|kerb:height|tactile_paving|wheelchair|ramp:wheelchair)$"~"."](37.5381475,126.9167236,37.5883603,126.9599085);
  nwr[highway][~"^(incline|width|surface|smoothness)$"~"."](37.5381475,126.9167236,37.5883603,126.9599085);
  node[highway=crossing](37.5381475,126.9167236,37.5883603,126.9599085);
  node[entrance](37.5381475,126.9167236,37.5883603,126.9599085);
  node[barrier](37.5381475,126.9167236,37.5883603,126.9599085);
  way[highway=steps](37.5381475,126.9167236,37.5883603,126.9599085);
  nwr[highway=elevator](37.5381475,126.9167236,37.5883603,126.9599085);
);
out meta geom;
