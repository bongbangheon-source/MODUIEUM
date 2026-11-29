"use client";

import { useEffect, useRef, useState } from "react";
import type { Place } from "./places";
import type { PlaceAccessibilityReply } from "./place-accessibility-types";

const assessmentText={accessible:"접근 가능 제보",partially_accessible:"부분 접근 가능 제보",
  inaccessible:"접근 불가 제보",unknown:"접근성 정보 없음"};

export function PlaceAccessibility({place,title,entrance=false}:{
  place:Place;title:string;entrance?:boolean;
}){
  const [state,setState]=useState<{pending:boolean;data?:PlaceAccessibilityReply;error?:string}>();
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function load(){
    controller.current?.abort();
    const active=new AbortController();
    controller.current=active;
    setState({pending:true});
    try{
      const response=await fetch("/api/place-accessibility",{method:"POST",cache:"no-store",
        headers:{"Content-Type":"application/json"},signal:active.signal,
        body:JSON.stringify({id:place.id,name:place.name,address:place.address,category:place.category,
          position:place.position,positionRole:entrance?"entrance":"representative"})});
      const body=await response.json();
      if(active.signal.aborted)return;
      if(!response.ok)throw new Error(typeof body.error==="string"?body.error:"접근성 정보를 조회하지 못했어요.");
      setState({pending:false,data:body});
    }catch(error){
      if(!active.signal.aborted)setState({pending:false,error:error instanceof Error?error.message:"접근성 정보를 조회하지 못했어요."});
    }
  }
  const data=state?.data;
  return <div className="route-provenance">
    <button type="button" className="secondary-action" disabled={state?.pending} onClick={()=>void load()}>
      {state?.pending?"접근성 조회 중":title+" 접근성 조회"}
    </button>
    {state?.error&&<p role="status">{state.error}</p>}
    {data&&<div role="status">
      <strong>{assessmentText[data.assessment]}</strong>
      {data.conflict&&<p>출처 정보가 충돌합니다. 현장 확인이 필요합니다.</p>}
      {data.candidateCount>0&&<p>같은 장소인지 확인할 후보 {data.candidateCount}건이 있습니다.</p>}
      {data.records.length>0&&<ul>{data.records.map((record,i)=><li key={record.source+"-"+i}>
        {record.source} · {assessmentText[record.assessment]} · 자료 시점 {record.updatedAt??"미기록"}
        <br/>{record.note}
        {record.features?.length ? <ul>{record.features.map(feature=><li key={feature}>{feature}</li>)}</ul> : null}
        {record.collectedAt&&<> · 조회 {new Date(record.collectedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</>}
        {record.sourceUrl&&<> <a href={record.sourceUrl} target="_blank" rel="noreferrer">자료 출처</a></>}
        {record.license&&<> · {record.license}</>}
      </li>)}</ul>}
      {data.facilityDetailStatus==="unavailable"&&<p>공공 상세 API 조회에 실패했습니다. 시설 등록 정보를 표시합니다.</p>}
      {data.facilityDetailStatus==="empty"&&<p>시설 ID에 일치하는 상세 항목이 없습니다.</p>}
      {!["ok","empty"].includes(data.cloudStatus)&&<p>외부 접근성 조회를 완료하지 못했습니다.</p>}
    </div>}
  </div>;
}
