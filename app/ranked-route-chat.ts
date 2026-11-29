import type { DisplayRoute } from "./external-route-types";

export function rankingIntent(text:string) {
  if(/(?:에서|부터).*(?:까지|으로|로\s?가)|최대\s*\d|경사\s*\d/.test(text))return null;
  if(/(?:왜|이유).*(?:경로|순위)|(?:순위|위험).*(?:이유|차이|비교|좋|요소)|(?:더|우선)\s*확인|어떤\s*점에서|내\s*조건.*적합/.test(text))return "explain";
  if(/(?:다른|대안).*(?:경로|길)/.test(text))return "alternative";
  if(/가장\s*(?:짧|가까)|최단/.test(text))return "shortest";
  if(/경사.*(?:적|낮)/.test(text))return "slope";
  if(/왜.*추천|추천.*이유|확인되지|미확인.*(?:구간|부분)/.test(text))return "explain";
  if(/휠체어.*(?:적합|찾아|추천)/.test(text))return "wheelchair";
  if(/계단.*피하.*(?:경로|길)/.test(text))return "stairs";
  return null;
}

export function rankedAnswer(intent:NonNullable<ReturnType<typeof rankingIntent>>,
  routes:readonly DisplayRoute[], current?:DisplayRoute) {
  const grade=current?.ranking?.grade??routes.find(route=>route.ranking)?.ranking?.grade;
  const ranked=routes.filter(route=>route.ranking&&route.ranking.grade===grade);
  const selected=intent==="alternative"?ranked.find(route=>route.id!==(current?.id??ranked[0]?.id)):
    intent==="shortest"?[...ranked].sort((a,b)=>a.distance-b.distance)[0]:current??ranked[0]??routes[0];
  if(!selected)return {text:intent==="alternative"?"표시할 만큼 다른 대안 경로가 확보되지 않았어요.":
    "비교할 보행 경로 후보를 확보하지 못했어요. 출발지·목적지와 이동 조건을 확인해 주세요."};
  const approach=selected.movement?.status==="approach_only"?(selected.movement.destinationEntry==="restricted"?
    "선택한 출입구는 이용이 제한돼요. 표시된 길은 시설 주변 실외 구간까지예요.":
    "표시된 길은 시설 주변까지예요. 출입구 접근성과 시설 내부 진입 근거가 부족해요."):"";
  const ranking=selected.ranking;
  if(!ranking)return {text:[approach,`실외 보행 후보는 ${selected.distance.toFixed(1)}m이고 약 ${Math.ceil(selected.seconds/60)}분으로 추정돼요.`].filter(Boolean).join(" "),
    routeId:selected.id};
  const rankLabel=ranking.grade+"등급 "+ranking.rank+"순위 "+(ranking.grade==="B"?"접속 미확인 후보":"양 끝 접속 근거 있음");
  const gaps=[...new Set((selected.criticalGaps??[]).map(gap=>
    ({origin:"출발지 접속",destination:"목적지 접속",entrance:"중간 출입구",crossing:"횡단보도 양쪽 연석",elevator:"승강기 접속·가동"}[gap.kind])))];
  const missing=new Set(selected.segmentRisks?.flatMap(segment=>segment.unknownRiskIndicators)??[]);
  const measurements=[["steps","계단"],["two_sided_kerb","횡단보도 양쪽 연석"],["width","유효 통행 폭"],
    ["slope","경사"],["elevatorOperation","승강기 가동"]].filter(([key])=>missing.has(key)).map(([,label])=>label);
  const text=[approach,intent==="shortest"?"같은 연결 등급의 표시 후보 중 거리가 가장 짧아요.":"",
    intent==="slope"?"후보별 보도 경사를 비교할 수 있는 연속 측정 자료를 확보하지 못했어요. 지도에 표시된 근거로 확인 항목을 비교할 수 있어요.":"",
    rankLabel+" · "+selected.distance.toFixed(1)+"m · 약 "+Math.ceil(selected.seconds/60)+"분(추정).",
    "근거 기반 추천 점수 "+ranking.score.toFixed(1)+"점, 정보 확보율 "+(ranking.coverage*100).toFixed(1)+"%, 미확인 거리 "+Math.round(ranking.unknownRatio*100)+"%.",
    selected.recommendationReason,gaps.length?"주요 확인 항목 "+gaps.join(", ")+".":"",
    measurements.length?"구간에서 추가로 확인할 항목은 "+measurements.join(", ")+"예요.":"",
    ranking.stability==null?"":"가중치 변경 시 같은 등급 1위 유지 비율 "+Math.round(ranking.stability*100)+"%.",
    ranking.comparisonUncertain?"후보 간 차이를 확정하기에 근거가 부족해요.":"",
    "출처 "+selected.attribution+". 점수는 통행 성공 확률이 아니에요."].filter(Boolean).join(" ");
  return {text,routeId:selected.id};
}
