import { cachedStationPublicData } from "../../station-public-data";
import { cachedCanopies } from "../../public-data-portal";

export async function GET(request: Request) {
  const station = new URL(request.url).searchParams.get("station");
  if (station !== "0240" && station !== "0241") return Response.json({error:"지원하지 않는 역입니다."},{status:400});
  const [data,canopies] = await Promise.all([cachedStationPublicData(station),cachedCanopies(station==="0240"?"신촌":"이대")]);
  return Response.json({...data,exits:canopies?.value??data.exits,
    canopyMode:canopies?"api":"snapshot",canopyCollectedAt:canopies?.collectedAt??null},
  {headers:{"Cache-Control":"no-store"}});
}
