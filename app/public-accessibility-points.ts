import observations from "../data/phase1/sinchon-expansion/phase8/public_accessibility_data.json" with {type:"json"};
import type { Position } from "./network";

export const publicAccessibilityPoints = observations.observations.flatMap(item => {
  if (!item.coordinate || item.coordinate.length !== 2) return [];
  const position:Position = [item.coordinate[0],item.coordinate[1]];
  const common = {id:item.id,name:item.placeName,position,date:item.observedAt,url:item.sourceUrl};
  if (item.property === "published_entrance_record" && item.value && typeof item.value === "object" && "rampInstalled" in item.value) {
    return [{...common,label:"공개 출입구 자료",rampReported:item.value.rampInstalled === true, note:item.value.rampInstalled === true
      ? "조사 당시 경사로 설치 기록. 현재 상태와 보행로 연결 미확인."
      : "조사 당시 경사로 미설치 기록. 현재 상태와 보행로 연결 미확인."}];
  }
  if (item.property === "published_elevator_location") {
    return [{...common,label:"승강기 위치 자료",rampReported:false,note:"공개 공간자료 위치. 가동현황 장비와 동일 여부 및 출입구 연결 미확인."}];
  }
  return [];
});
