"use client";

import { routeFailures, type Conditions } from "./mobility-chat";
import { wheelchairModes, type WheelchairMode } from "./wheelchair";
import type { compareWheelchairRoutes, planRoute } from "./routing";
import type { Network, Point } from "./network";
import { routeSources } from "./travel-state";

type Props = {
  network?:Network; start?:Point; end?:Point;
  conditions:Conditions; profile:"solo"|"accompanied"; question?:string;
  result?:ReturnType<typeof planRoute>; selected:number;
  wheelchairComparison?:ReturnType<typeof compareWheelchairRoutes>;
  onConditions(patch:Partial<Conditions>):void; onProfile(profile:Props["profile"]):void;
  onSelect(index:number):void; onCalculate():void;
};

export function RouteControls(props:Props) {
  const {network,start,end,conditions,result,selected}=props;
  return <div className="route-form">
    <form className="route-form route-inputs" onSubmit={event=>{event.preventDefault();props.onCalculate();}}>
      <fieldset>
        <legend>이동 조건</legend>
        <label className="profile-choice">편집할 이동 방식
          <select value={props.profile} onChange={e=>props.onProfile(e.target.value==="accompanied"?"accompanied":"solo")}>
            <option value="solo">일반 이동 (혼자)</option><option value="accompanied">동행 이동</option>
          </select>
        </label>
        {conditions.wheelchair===true&&<label className="profile-choice">휠체어 경로 모드
          <select value={conditions.wheelchairMode??"balanced"} onChange={e=>props.onConditions({wheelchairMode:e.target.value as WheelchairMode})}>
            {Object.entries(wheelchairModes).map(([id,mode])=><option key={id} value={id}>{mode.label}</option>)}
          </select>
        </label>}
        {conditions.wheelchair===true&&<label className="profile-choice">휠체어 유형
          <select value={conditions.wheelchairType??""} onChange={e=>props.onConditions({wheelchairType:
            e.target.value==="manual"||e.target.value==="powered"?e.target.value:null})}>
            <option value="">선택 안 함</option><option value="manual">수동</option><option value="powered">전동</option>
          </select>
        </label>}
        <div className="route-options">
          <label><input type="checkbox" checked={conditions.wheelchair===true} onChange={e=>props.onConditions({wheelchair:e.target.checked})}/> 휠체어 이용</label>
          <label><input type="checkbox" checked={conditions.walkingAid===true}
            onChange={e=>props.onConditions({walkingAid:e.target.checked})}/> 보행 보조기구 이용</label>
          {conditions.wheelchair===true&&<label><input type="checkbox" checked={conditions.allowDetour===false}
            onChange={e=>props.onConditions({allowDetour:e.target.checked?false:null})}/> 같은 등급 최단 후보 대비 15% 이내만</label>}
          <label><input type="checkbox" disabled={conditions.wheelchair===true} checked={conditions.wheelchair!==true&&conditions.avoidSteps!==true}
            onChange={e=>props.onConditions({avoidSteps:!e.target.checked})}/> 계단 허용</label>
          <label>최대 경사 (%)<input type="number" min="0" step="any" placeholder="제한 없음" value={conditions.maxSlope??""}
            onChange={e=>props.onConditions({maxSlope:e.target.value===""?null:Number(e.target.value),avoidSteep:e.target.value===""?null:true})}/></label>
          {conditions.wheelchair===true&&<>
            <label>최대 단차 (cm)<input type="number" min="0" step="any" value={conditions.maxKerbMeters==null?"":Number((conditions.maxKerbMeters*100).toFixed(5))}
              placeholder="제한 없음" onChange={e=>props.onConditions({maxKerbMeters:e.target.value===""?null:Number(e.target.value)/100})}/></label>
            <label>최소 통과 폭 (cm)<input type="number" min="0" step="any" value={conditions.minWidthMeters==null?"":Number((conditions.minWidthMeters*100).toFixed(5))}
              placeholder="제한 없음" onChange={e=>props.onConditions({minWidthMeters:e.target.value===""?null:Number(e.target.value)/100})}/></label>
          </>}
          <label>최대 이동 거리 (m)<input type="number" min="0" step="any" placeholder="제한 없음" value={conditions.maxDistance??""}
            onChange={e=>props.onConditions({maxDistance:e.target.value===""?null:Number(e.target.value)})}/></label>
        </div>
        {conditions.avoidSteep===true&&conditions.maxSlope===null&&
          <button type="button" className="chat-recalculate" onClick={()=>props.onConditions({avoidSteep:false})}>경사 수치 제한 없이 계산</button>}
      </fieldset>
      <button className="find-route" disabled={!start||!end||!network}>경로 계산</button>
    </form>
    <section aria-labelledby="route-results-title">
      <h3 id="route-results-title" tabIndex={-1}>경로 비교</h3>
      <p className="route-note" role="status">
        {result?.primary ? "현재 추천 "+result.primary.distance.toFixed(1)+"m. 출발지·목적지나 조건을 바꾸면 다시 계산합니다." :
          result?.reason ? routeFailures[result.reason] : props.question??"보행 노드를 선택하면 경로를 계산할 수 있습니다."}
      </p>
      {result?.primary && <div className="route-results">
        {[result.primary,result.alternative].map((option,index)=>option && <div className="route-option" key={index}>
          <button type="button" className="route-card" aria-pressed={selected===index} onClick={()=>props.onSelect(index)}>
            <strong>{index ? "대안 경로" : option.level==="candidate" ? "추천 후보" : "추천 경로"} · {option.distance.toFixed(1)} m</strong>
            <span>{option.level==="candidate" ? "접근성 미확인 후보" : "지도 기록상 요청 조건 충족"}</span>
            <span>약 {(option.seconds/60).toFixed(1)}분 · {option.speed} m/s 가정</span>
            <span>계단 {option.constraints.steps} · 휠체어 미확인 {option.constraints.unknownWheelchair} · 경사 미확인 {option.constraints.unknownSlope}개 구간</span>
            <span>최대 기록 경사 {option.constraints.maxKnownSlope===null?"미확인":option.constraints.maxKnownSlope.toFixed(1)+"%"} · 통행 조건 확인 필요 {option.constraints.accessReview}개</span>
            {option.uncertainty&&<>
              <span>명시 가능 {option.uncertainty.confirmedDistance.toFixed(1)}m · 미확인 {option.uncertainty.unknownDistance.toFixed(1)}m
                {" "}({(option.uncertainty.unknownRatio*100).toFixed(1)}%, {option.uncertainty.unknownSegments}개 엣지)</span>
              <span>불확실성 점수 {option.uncertainty.score.toFixed(2)} / 1 · 명시 통행 불가 구간 제외</span>
              <span>주요 근거 {option.uncertainty.reasons.slice(0,4).join(", ")||"추가 미확인 항목 없음"}</span>
              <span>OSM 기준 시점 {[...new Set(option.segments.flatMap(s=>s.evidence?.snapshotAt??[]))].join(", ")||"미기록"}</span>
            </>}
            <span>검증 {option.verification.verified} · 미검증 {option.verification.unverified}개 구간</span>
          </button>
          <details className="route-provenance"><summary>{index?"대안":"추천"} 경로 데이터 출처</summary>
            <ul>{routeSources(option.segments).map(item=><li key={item.source}>{item.source} · 검증 {item.verified} · 미검증 {item.unverified}</li>)}</ul>
          </details>
        </div>)}
        {!props.wheelchairComparison&&!result.alternative&&<p className="route-note">현재 조건에 맞는 다른 경로가 없습니다.</p>}
        <p className="route-note">이동 시간은 가정한 속도로 추정했습니다. 지도 기록은 현장 통행 안전성을 보장하지 않습니다.</p>
      </div>}
      {result?.primary?.uncertainty&&<p className="route-note">
        {result.primary.uncertainty.unknownSegments>0&&"이 경로에는 휠체어 통행 가능 여부가 확인되지 않은 구간이 포함되어 있습니다. "}
        표시된 불확실성 점수는 실제 통행 성공 확률이 아닙니다.
      </p>}
      {props.wheelchairComparison&&<details className="route-provenance">
        <summary>휠체어 모드별 경로 비교</summary>
        <ul>{props.wheelchairComparison.groups.map(({modes,route})=><li key={modes.join("|")}>
          <button type="button" className="secondary-action" onClick={()=>props.onConditions({wheelchairMode:modes[0]})}>
            {modes.map(mode=>wheelchairModes[mode].label).join(" · ")} · {route.distance.toFixed(1)}m · 미확인 {route.uncertainty?.unknownDistance.toFixed(1)}m
          </button>
          {modes.length>1&&<p>이 조건에서 각 비용 정책이 같은 엣지 순서를 선택했습니다.</p>}
        </li>)}
        {Object.entries(props.wheelchairComparison.results).map(([id,value])=>value.reason&&
          <li key={id}>{wheelchairModes[id as WheelchairMode].label} · {routeFailures[value.reason]}</li>)}</ul>
      </details>}
    </section>
  </div>;
}
