import snapshot from "../../../data/phase1/sinchon-expansion/phase9-6/centers.json" with {type:"json"};
import {matchSupportCenters, supportOperator, supportPosition} from "../../mobility-support";
import {cachedCenters} from "../../public-data-portal";

export async function GET(request:Request) {
  const params = new URL(request.url).searchParams;
  const value = (key:string) => (params.get(key) ?? "").trim().slice(0,120);
  const vehicle = value("vehicle");
  const position = params.has("lon") && params.has("lat") && value("lon") && value("lat")
    ? supportPosition([Number(value("lon")),Number(value("lat"))]) : null;
  const live=await cachedCenters();
  const matches = matchSupportCenters([...(live?.value??snapshot.centers),supportOperator],{
    origin:value("origin"),destination:value("destination"),eligibility:value("eligibility"),keyword:value("q"),
    vehicle:vehicle==="wheelchair"||vehicle==="slope"||vehicle==="lift" ? vehicle : "any",position,
  });
  return Response.json({matches,source:snapshot.source,collectedAt:live?.collectedAt??snapshot.collectedAt,mode:live?"api":"snapshot"},
    {headers:{"Cache-Control":"no-store"}});
}
