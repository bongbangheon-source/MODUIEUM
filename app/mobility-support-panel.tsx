"use client";

import { useEffect, useRef, useState } from "react";
import { supportPosition, type SupportCenter, type SupportPosition, type SupportReply } from "./mobility-support";

const schedule = (range:(string|null)[]) =>
  range.some(Boolean) ? (range[0] ?? "시작 미기록")+" ~ "+(range[1] ?? "종료 미기록") : "미기록";
const shown = (value:string|number|null) => value ?? "미기록";

function CenterDetails({center,source,onMap}:{center:SupportCenter;source:string;onMap(center:SupportCenter):void}) {
  const {phones,website} = center;
  return <>
    <p>{center.address ?? "센터 주소 미기록"}</p>
    <div className="support-links">
      {phones.map(phone=><a key={phone} href={"tel:"+phone}>전화 {phone}</a>)}
      {website&&<a href={website} target="_blank" rel="noreferrer">운영기관 접수 사이트</a>}
      {supportPosition(center.position)&&<button type="button" className="secondary-action" onClick={()=>onMap(center)}>센터 지도 위치</button>}
    </div>
    {!phones.length&&<p>예약 전화 미기록 또는 형식 미확인</p>}
    <dl>
      <dt>예약 앱</dt><dd>{shown(center.app)}</dd>
      <dt>보유 차량</dt><dd>{shown(center.vehicleTypes)} · 전체 {shown(center.total)} · 슬로프형 {shown(center.slope)} · 리프트형 {shown(center.lift)}</dd>
      <dt>이용 대상</dt><dd>{shown(center.eligibility)}</dd>
      <dt>이용 제한</dt><dd>{shown(center.restrictions)}</dd>
      <dt>요금</dt><dd>{shown(center.fare)}</dd>
      <dt>예약 접수시간</dt><dd>평일 {schedule(center.reservationWeekday)} · 주말 {schedule(center.reservationWeekend)}</dd>
      <dt>차량 운행시간</dt><dd>평일 {schedule(center.operationWeekday)} · 주말 {schedule(center.operationWeekend)}</dd>
      <dt>사전 예약</dt><dd>{shown(center.advance)}</dd>
      <dt>관내 운행</dt><dd>{shown(center.inside)}</dd>
      <dt>관외 운행</dt><dd>{shown(center.outside)}</dd>
      <dt>관리기관</dt><dd>{shown(center.agency)}</dd>
    </dl>
    {center.scheduleNote&&<p>{center.scheduleNote}</p>}
    <p>데이터 기준 {shown(center.date)} · <a href={center.source ?? source} target="_blank" rel="noreferrer">원본 자료</a></p>
  </>;
}

export function MobilitySupportPanel({origin,destination,position,wheelchair,notice,onMap}:{
  origin:string;destination:string;position?:SupportPosition;wheelchair:boolean;notice?:string;
  onMap(center:SupportCenter):void;
}) {
  const [reply,setReply] = useState<SupportReply>();
  const [status,setStatus] = useState<"idle"|"loading"|"error">("idle");
  const [locationStatus,setLocationStatus] = useState("");
  const [current,setCurrent] = useState<SupportPosition|null>(null);
  const [locationMode,setLocationMode] = useState<"selected"|"current">("selected");
  const controller = useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const selectedLocation = locationMode === "current" ? current : position;
  function getLocation(){
    if (!navigator.geolocation) { setLocationStatus("현재 위치를 사용할 수 없습니다. 출발 지역을 입력하세요."); return; }
    setLocationStatus("현재 위치 확인 중");
    navigator.geolocation.getCurrentPosition(result=>{
      setCurrent(supportPosition([result.coords.longitude,result.coords.latitude]));
      setLocationMode("current");
      setLocationStatus("현재 위치를 거리 비교에 사용합니다. 출발 지역은 입력값이 우선합니다.");
    },()=>setLocationStatus("현재 위치를 확인하지 못했습니다. 출발 지역을 입력하세요."),
    {timeout:8000,maximumAge:60000});
  }
  async function search(form:HTMLFormElement){
    controller.current?.abort();
    const active = new AbortController();
    controller.current=active;
    setReply(undefined);
    setStatus("loading");
    const params = new URLSearchParams();
    for (const [key,value] of new FormData(form)) if (typeof value==="string"&&value.trim()) params.set(key,value.trim());
    if (selectedLocation) {
      params.set("lon",String(selectedLocation[0]));
      params.set("lat",String(selectedLocation[1]));
    }
    try {
      const response=await fetch("/api/mobility-support?"+params,{signal:active.signal,cache:"no-store"});
      if (!response.ok) throw new Error();
      const body:SupportReply=await response.json();
      if (!active.signal.aborted) {setReply(body);setStatus("idle");}
    } catch {
      if (!active.signal.aborted) setStatus("error");
    }
  }
  return <div>
    {notice&&<p className="route-note">{notice}</p>}
    <details id="mobility-support" className="route-provenance mobility-support">
    <summary>교통약자 이동지원 차량 안내</summary>
    <p>차량 이용 문의를 위한 안내입니다. 이용 자격, 예약 가능 여부와 실시간 배차는 운영기관에 확인하세요.</p>
    <form onSubmit={event=>{event.preventDefault();void search(event.currentTarget);}}>
      <label>출발 지역<input name="origin" maxLength={120} defaultValue={origin} placeholder="예: 서울 서대문구"/></label>
      <label>도착 지역<input name="destination" maxLength={120} defaultValue={destination} placeholder="예: 경기 고양시"/></label>
      <label>센터명·소재지<input name="q" maxLength={120} placeholder="선택 입력"/></label>
      <label>차량 유형<select name="vehicle" defaultValue={wheelchair?"wheelchair":"any"}>
        <option value="any">전체</option><option value="wheelchair">휠체어 탑승 지원 기록</option>
        <option value="slope">슬로프형 보유 기록</option><option value="lift">리프트형 보유 기록</option>
      </select></label>
      <label>이용 대상에 포함된 표현<input name="eligibility" maxLength={120} placeholder="예: 임산부, 중증보행장애인"/></label>
      <div className="support-links">
        <button type="button" className="secondary-action" onClick={getLocation}>현재 위치 사용</button>
        {locationMode==="current"&&<button type="button" className="secondary-action" onClick={()=>{setLocationMode("selected");setLocationStatus("");}}>선택한 출발지 사용</button>}
        <button type="submit" className="find-route" disabled={status==="loading"}>센터 검색</button>
      </div>
    </form>
    <p role="status">{status==="loading"?"이동지원센터 조회 중":status==="error"?"센터를 조회하지 못했습니다."
      :reply?reply.matches.length?reply.matches.length+"개 문의 후보":"일치하는 센터 기록을 찾지 못했습니다. 지역이나 차량 조건을 확인해 주세요.":locationStatus}</p>
    {reply&&<p>{reply.mode==="api"?"공공데이터포털 API":"저장 자료"} · 수집 {new Date(reply.collectedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</p>}
    {reply?.matches.map(({center,area,distanceKm})=><details key={center.id} className="support-center">
      <summary>{center.name} · {area==="recorded"?"운행 지역 표기 일치":area==="conditional"?"관외 조건 확인 필요":"운행 지역 문의 필요"}</summary>
      {distanceKm!==null&&<p>선택 위치에서 센터까지 직선 약 {distanceKm.toFixed(1)}km</p>}
      <CenterDetails center={center} source={reply.source} onMap={onMap}/>
    </details>)}
    </details>
  </div>;
}
