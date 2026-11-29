"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, MapPin, MessageCircle, Sparkles } from "lucide-react";
import { explainRoute, routeFailures, validateConditions, type Conditions } from "./mobility-chat";
import type { planRoute } from "./routing";
import type { DisplayRoute } from "./external-route-types";
import { explainStation, stationQuestion } from "./station-chat";
import { isSupportQuestion, supportRegion, type SupportReply } from "./mobility-support";
import { rankedAnswer, rankingIntent } from "./ranked-route-chat";
import {matchPhase7Landmarks,phase7Landmarks} from "./phase7-landmarks";
import {externalDistance} from "./external-validation";
import type {Place} from "./places";

type Turn = {id:number; kind:"user"|"assistant"; text:string; conditions?:Conditions; source?:string; phone?:string; support?:boolean; routeId?:string;places?:Place[]};
type Comparison = {conditions:Conditions; result?:ReturnType<typeof planRoute>};
const bool = (value:boolean|null) => value===null ? "미지정" : value ? "예" : "아니요";

export function MobilityPanel({selected,conditions,comparison,current,externalCandidate,rankedRoutes,routeFailure,question,supportAreas,onSupport,onApply,onClear,onShow,onMap,onRanked,onPlace,onCompare,routeOrigin,onDetourAlternative}: {
  selected:{start?:{name:string}; end?:{name:string}};conditions:Conditions;externalCandidate?:DisplayRoute;
  comparison:{solo:Comparison;accompanied:Comparison};current?:ReturnType<typeof planRoute>;question?:string;
  supportAreas:{origin:string;destination:string};onSupport():void;
  rankedRoutes?:DisplayRoute[];onRanked(id:string):void;
  routeFailure?:string;
  onPlace(place:Place):void;
  onCompare(signal?:AbortSignal):Promise<string>;
  routeOrigin?:import("./external-route-types").RouteEndpoint;
  onDetourAlternative():void;
  onApply(previous:Conditions,next:Conditions):void;onClear():void;onShow(index:number):void;onMap():void;
}) {
  const [message,setMessage]=useState("");
  const [turns,setTurns]=useState<Turn[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [retryAt,setRetryAt]=useState(0);
  const active = useRef<AbortController|null>(null);
  const sequence = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const previousSupport = useRef<{origin:string;destination:string}|undefined>(undefined);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{if(log.current) log.current.scrollTop=log.current.scrollHeight;},[turns,busy]);
  const add = (turn:Omit<Turn,"id">) => {
    const id=++sequence.current;
    setTurns(existing=>[...existing.slice(-19),{...turn,id}]);
  };

  const send = async () => {
    const text=message.trim();
    if (!text || active.current) return;
    if (Date.now()<retryAt) {setError("요청 제한 시간 이후에 다시 시도해 주세요.");return;}
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError("");setMessage("");
    add({kind:"user",text});
    try {
      if(/동행.*(?:비교|달라)|혼자.*동행.*(?:비교|차이)/.test(text)){
        add({kind:"assistant",text:await onCompare(controller.signal)});
        return;
      }
      if(/멀어도.*다른.*(?:경로|길)/.test(text)&&selected.start&&selected.end){
        onDetourAlternative();
        add({kind:"assistant",text:"같은 통행 조건으로 다시 계산하고 대안이 있으면 지도에 표시합니다."});
        return;
      }
      if(/정보.*(?:많|우선).*추천|근거\s*우선|최단거리.*(?:우선|찾|추천)|조금\s*멀어도.*괜찮/.test(text)){
        const next=/최단거리/.test(text)?{...conditions,wheelchairMode:"distance_first" as const}:
          /멀어도/.test(text)?{...conditions,allowDetour:true}:{...conditions,wheelchairMode:"uncertainty_minimized" as const};
        onApply(conditions,next);
        add({kind:"assistant",text:/최단거리/.test(text)?"최단거리 우선으로 계산합니다.":
          /멀어도/.test(text)?"우회 제한을 풀고 입력된 통행 조건으로 계산합니다.":"접근성 근거 우선으로 계산합니다."});
        return;
      }
      if(/정말.*휠체어|휠체어.*실제로.*갈/.test(text)&&externalCandidate){
        add({kind:"assistant",...rankedAnswer("explain",rankedRoutes??[],externalCandidate)});
        return;
      }
      const nearby=/(?:근처.*?|갈\s*수\s*있는\s*)(카페|식당|상점|약국|도서관).*?(?:추천|찾|알려)/.exec(text);
      if(nearby){
        const anchor=phase7Landmarks.find(place=>place.id==="phase7:sinchon"&&text.includes("신촌역"));
        const response=await fetch("/api/places?"+new URLSearchParams({q:nearby[1],source:"local"}),{signal:controller.signal});
        if(!response.ok)throw Error("장소 검색에 실패했습니다.");
        const {places}=await response.json() as {places:Place[]};
        const matches=anchor?places.filter(place=>externalDistance(anchor.position,place.position)<=800)
          .sort((a,b)=>externalDistance(anchor.position,a.position)-externalDistance(anchor.position,b.position)):places;
        const departure=anchor?{position:anchor.position,placeId:anchor.id,entranceId:anchor.entranceId}:routeOrigin;
        if(departure&&/갈\s*(?:수\s*있는|만한)/.test(text)){
          if(conditions.avoidSteep===true&&conditions.maxSlope===null){
            add({kind:"assistant",text:"장소별 경로 비교에 적용할 최대 경사(%)를 알려주세요."});
            return;
          }
          const results=await Promise.all(matches.slice(0,3).map(async place=>{
            const res=await fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
              signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)]),body:JSON.stringify({origin:departure,
                destination:{position:place.position,type:"PLACE_APPROACH"},wheelchair:conditions.wheelchair===true,
                avoidSteps:conditions.avoidSteps===true,wheelchairMode:conditions.wheelchairMode??undefined,
                maxSlope:conditions.maxSlope??undefined,maxDistance:conditions.maxDistance??undefined,
                allowDetour:conditions.allowDetour??undefined,maxKerbMeters:conditions.maxKerbMeters??undefined,
                minWidthMeters:conditions.minWidthMeters??undefined,localOnly:true})});
            const body=res.ok?await res.json():null;
            return {place,route:body?.routes?.[0] as DisplayRoute|undefined,reason:body?.reason as string|undefined};
          }).map((task,index)=>task.catch(()=>({place:matches[index],route:undefined,reason:"경로 API 응답을 받지 못했습니다."}))));
          const ranked=results.sort((a,b)=>Number(!a.route)-Number(!b.route)||
            (b.route?.ranking?.score??0)-(a.route?.ranking?.score??0)||(a.route?.distance??0)-(b.route?.distance??0));
          if(controller.signal.aborted)return;
          add({kind:"assistant",text:ranked.length?ranked.map(({place,route,reason})=>route?
            place.name+" "+route.distance.toFixed(0)+"m · 실외 접근 후보":place.name+" · "+(reason??"현재 조건으로 후보 없음")).join("\n"):
            "비교할 장소 검색 결과를 찾지 못했어요.",places:ranked.map(r=>r.place)});
          return;
        }
        add({kind:"assistant",text:matches.length?"장소 목록에서 선택하면 목적지에 반영합니다. 출입구 접근성은 경로에서 따로 확인해 주세요.":
          "현재 장소 자료에서 조건에 맞는 검색 결과를 찾지 못했어요.",places:matches.slice(0,3)});
        return;
      }
      const named=/(.*?)\s*(?:에서|부터)\s*(.*?)\s*까지.*휠체어/.exec(text);
      if(named){
        const origin=matchPhase7Landmarks(named[1],true)[0],destination=matchPhase7Landmarks(named[2],true)[0];
        if(origin&&destination){
          onApply(conditions,{...conditions,origin:origin.name,destination:destination.name,wheelchair:true});
          add({kind:"assistant",text:origin.name+"에서 "+destination.name+"까지 휠체어 조건으로 계산합니다."});
          return;
        }
      }
      if(/(?:건물|시설|목적지).*안까지|시설.*진입/.test(text)&&externalCandidate){
        add({kind:"assistant",text:"현재 후보에서 시설 내부 진입을 확인할 근거가 부족해요. 표시된 경로의 끝점과 시설 위치를 지도에서 확인할 수 있어요.",
          routeId:externalCandidate.id});
        return;
      }
      if (isSupportQuestion(text) || (previousSupport.current && /예약은\s*어디|오늘\s*밤|심야|다른\s*지역|어디서\s*예약/.test(text))) {
        const route = /(?:^|\s)([^!?.,]+?)(?:에서|부터)\s+([^!?.,]+?)(?:까지|으로|로)(?:\s|$)/.exec(text);
        const namedOrigin = route?.[1] ?? /(?:^|\s)(신촌(?:역)?|이대(?:역)?|서울(?:시|특별시)?|[가-힣]+[구시군])(?:에서|부터)(?:\s|$)/.exec(text)?.[1];
        const requestedOrigin = namedOrigin && supportRegion(namedOrigin).length ? namedOrigin : "";
        const requestedDestination = route?.[2] && supportRegion(route[2]).length ? route[2] : "";
        const origin = requestedOrigin || supportAreas.origin || previousSupport.current?.origin || "";
        const destination = requestedDestination || (requestedOrigin ? "" : supportAreas.destination || previousSupport.current?.destination || "");
        previousSupport.current={origin,destination};
        if (!origin) {
          add({kind:"assistant",text:"출발 지역을 알려주세요. 다른 지역으로 이동한다면 도착 지역도 알려주시면 운행 지역을 비교할 수 있어요.",support:true});
          return;
        }
        const vehicle = /리프트형/.test(text) ? "lift" : /슬로프형/.test(text) ? "slope"
          : /휠체어/.test(text)||conditions.wheelchair===true ? "wheelchair" : "any";
        const response = await fetch("/api/mobility-support?"+new URLSearchParams({origin,destination,vehicle}),
          {signal:controller.signal,cache:"no-store"});
        if (!response.ok) throw new Error("교통약자 이동지원센터를 조회하지 못했어요.");
        const body:SupportReply=await response.json();
        if (controller.signal.aborted) return;
        if (!body.matches.length) add({kind:"assistant",text:"입력한 조건에 맞는 센터 기록을 찾지 못했습니다. 출발·도착 지역과 차량 유형을 확인해 주세요.",support:true,source:body.source});
        for (const {center,area} of body.matches.slice(0,2)) {
          const hours = (values:(string|null)[])=>values.some(Boolean)?values.map(v=>v??"미기록").join("~"):"미기록";
          const areaText = area==="recorded" ? "자료에 운행 지역이 기재되어 있습니다."
            : area==="conditional" ? "관외 운행 조건을 운영기관에 확인하세요." : "해당 출발·도착 지역 운행 여부는 센터에 문의하세요.";
          add({kind:"assistant",support:true,source:center.source??body.source,phone:center.phones[0],
            text:[center.name+". "+areaText,
              center.eligibility ? "등록된 이용 대상 기준은 상세 화면에서 확인할 수 있습니다." : "이용 대상 미기록.",
              "차량 운행 평일 "+hours(center.operationWeekday)+" / 주말 "+hours(center.operationWeekend)+".",
              "예약 접수 평일 "+hours(center.reservationWeekday)+" / 주말 "+hours(center.reservationWeekend)+".",
              center.scheduleNote,center.advance ? "사전 접수 "+center.advance : null,
              center.phones[0] ? "전화 문의 "+center.phones[0]+"." : null,
              "개별 이용 자격과 실시간 배차·예약 가능 여부는 운영기관에 확인하세요."].filter(Boolean).join(" ")});
        }
        return;
      }
      if(/왜.*(?:못\s*찾|찾을\s*수\s*없|경로.*없)|다른\s*출입구|접속.*(?:무슨|뜻)|출입구.*폐쇄/.test(text)&&selected.start&&selected.end){
        const alternative=rankedRoutes?.find(route=>route.lastMeter?.origin.alternativeEntrance||route.lastMeter?.destination.alternativeEntrance);
        const answer=alternative&&/다른\s*출입구/.test(text)?
          {text:"같은 시설의 다른 출입구까지 계산한 후보가 있어요. 시설 내부에서 원래 지점까지 이어지는지는 미확인입니다.",routeId:alternative.id}:
          {text:routeFailure??(externalCandidate?.ranking?.grade==="B"?
            "보행 경로 형상은 있지만 선택한 위치까지 끝점이 이어지는 근거가 부족해요. 접속 미확인이 폐쇄를 뜻하지는 않아요.":
            "현재 후보의 접속 정보만으로 출입구의 실시간 운영 상태를 확정할 수 없어요.")};
        add({kind:"assistant",...answer});
        return;
      }
      if(/계단(?:이|은)?\s*없는.*(?:다시|찾|길)/.test(text)&&selected.start&&selected.end){
        onApply(conditions,{...conditions,avoidSteps:true,...(/혼자/.test(text)?{companionship:"solo" as const}:{})});
        add({kind:"assistant",text:"현재 출발지와 목적지에 계단 회피 조건을 적용했어요."});
        return;
      }
      const station = stationQuestion(text);
      if (station) {
        const usesMetro = station.topic === "elevators" || station.topic === "exits";
        const answers = await Promise.all(station.stations.map(async code => {
          const endpoint = usesMetro ? "/api/metro-elevators" : "/api/station-facilities";
          const response = await fetch(endpoint + "?station=" + code,{signal:controller.signal,cache:"no-store"});
          const data = response.ok ? await response.json() : null;
          return explainStation(usesMetro ? null : data, usesMetro ? data : null, station.topic);
        }));
        if (!controller.signal.aborted) for (const answer of answers) add({kind:"assistant",...answer});
        return;
      }
      const intent=rankingIntent(text);
      if(intent&&(intent!=="stairs"||conditions.avoidSteps===true||conditions.wheelchair===true)){
        if(intent==="wheelchair"&&conditions.wheelchair!==true&&selected.start&&selected.end){
          onApply(conditions,{...conditions,wheelchair:true});
          add({kind:"assistant",text:"선택한 출발지와 목적지에 휠체어 조건을 적용했어요. 경로 후보 계산 후 점수와 미확인 구간을 확인하세요."});
        }else if(!selected.start||!selected.end){
          add({kind:"assistant",text:"출발지와 목적지를 먼저 선택해 주세요. 두 지점 사이에서 실제 계산된 후보를 비교할 수 있어요."});
        }else add({kind:"assistant",...rankedAnswer(intent,rankedRoutes??[],externalCandidate)});
        return;
      }
      const response=await fetch("/api/mobility",{
        method:"POST",cache:"no-store",signal:controller.signal,
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({message:text,previous:conditions,
          pendingSlope:conditions.avoidSteep===true&&conditions.maxSlope===null}),
      });
      const body=await response.json();
      if (!response.ok) {
        const wait=Number(response.headers.get("retry-after"));
        if (response.status===429&&wait>0) setRetryAt(Date.now()+wait*1000);
        throw new Error(typeof body.error==="string"?body.error:"이동 조건을 분석하지 못했어요.");
      }
      const next=validateConditions(body.conditions);
      if (!next) throw new Error("조건 형식이 올바르지 않아 적용하지 않았어요.");
      if (controller.signal.aborted) return;
      onApply(conditions,next);
      add({kind:"assistant",text:"추출한 조건을 경로 탐색에 반영했어요. 아래에서 현재 지도 지점과 계산 결과를 확인하세요.",conditions:next});
    } catch (failure) {
      if (!controller.signal.aborted) {
        setMessage(existing=>existing||text);
        setError(failure instanceof Error&&failure.message ? failure.message : "이동 조건을 분석하지 못했어요.");
      }
    } finally {
      if (active.current===controller) {active.current=null;setBusy(false);}
    }
  };
  const clear=()=>{
    active.current?.abort();active.current=null;setBusy(false);
    previousSupport.current=undefined;
    setTurns([]);setMessage("");setError("");onClear();
  };
  const scenario={solo:comparison.solo.conditions,accompanied:comparison.accompanied.conditions};
  const outcome=(value:Comparison)=>{
    const result=value.result;
    return result?.primary ? result.primary.distance.toFixed(1)+"m · "+(result.primary.level==="candidate"?"미확인 후보":"조건 충족")
      : result?.reason ? routeFailures[result.reason] : "지점 또는 조건 확인 필요";
  };

  return <section id="chat-pane" className="chat mobility-chat" aria-labelledby="chat-title" aria-busy={busy}>
    <div className="section-top"><div className="section-icon lavender"><Sparkles size={18}/></div>
      <h2 id="chat-title" tabIndex={-1}>AI 이동 조건</h2>
      {turns.length>0&&<button className="chat-clear" onClick={clear}>대화 지우기</button>}
    </div>
    <div className="chat-context" aria-label="채팅이 사용하는 지도 지점">
      <span><b>출발지</b> {selected.start?.name??"미선택"}</span>
      <span><b>목적지</b> {selected.end?.name??"미선택"}</span>
    </div>
    <div className="chat-log" ref={log} role="log" aria-label="이동 대화" aria-live="polite">
      {!turns.length && <div className="chat-empty">
        <div className="chat-symbol"><MessageCircle size={28} strokeWidth={1.5}/></div>
        <h3>어떻게 이동할까요?</h3>
        <p>출발지와 목적지, 계단 회피처럼 필요한 이동 조건을 알려주세요.</p>
        <button className="chat-example" onClick={()=>setMessage("계단 없는 길로 가고 싶어")}>계단 없는 길로 가고 싶어</button>
      </div>}
      {turns.map(turn=><article key={turn.id} className={"chat-turn "+turn.kind}>
        <p>{turn.text}</p>
        {turn.places?.map(place=><button key={place.id} type="button" className="secondary-action"
          onClick={()=>onPlace(place)}>{place.name} 목적지로 선택</button>)}
        {turn.source&&<a href={turn.source} target="_blank" rel="noreferrer">자료 출처</a>}
        {turn.routeId&&rankedRoutes?.some(route=>route.id===turn.routeId)&&
          <button type="button" className="secondary-action" onClick={()=>onRanked(turn.routeId!)}>지도에서 후보 보기</button>}
        {turn.phone&&<> · <a href={"tel:"+turn.phone}>전화 문의</a></>}
        {turn.support&&<> · <button type="button" className="secondary-action" onClick={onSupport}>센터 상세 검색</button></>}
        {turn.conditions&&<details><summary>추출한 이동 조건</summary><pre>{JSON.stringify(turn.conditions,null,2)}</pre></details>}
      </article>)}
      {busy&&<p className="chat-working">이동 조건을 분석하고 있어요.</p>}
    </div>
    {error&&<p className="route-message" role="alert">{error}</p>}
    {turns.some(turn=>turn.conditions)&&<div className="chat-current" aria-label="현재 경로 결과">
      <p role="status">{externalCandidate ?
        `${externalCandidate.source==="phase55"?"신촌 로컬 후보":"외부 보행 후보"} ${externalCandidate.distance.toFixed(1)}m · 접근성 미확인 ${(externalCandidate.unknownRatio*100).toFixed(0)}%${externalCandidate.originConnected&&externalCandidate.destinationConnected?"":" · 출입구 접속 확인 필요"}`
        : current?.primary ? explainRoute(current.primary) : current?.reason ? routeFailures[current.reason] : question}</p>
      {[current?.primary,current?.alternative].map((route,i)=>route&&<button type="button" className="chat-route" key={i} onClick={()=>onShow(i)}>
        <MapPin size={14}/>{i?"대안":"계산 경로"} · {route.distance.toFixed(1)}m 지도에 표시
      </button>)}
    </div>}
    <details className="travel-comparison">
      <summary>혼자 이동 · 동행 비교</summary>
      <table><thead><tr><th scope="col">이동 조건</th><th scope="col">혼자</th><th scope="col">동행</th></tr></thead>
        <tbody>{([
          ["휠체어",bool(scenario.solo.wheelchair),bool(scenario.accompanied.wheelchair)],
          ["계단 회피",bool(scenario.solo.avoidSteps),bool(scenario.accompanied.avoidSteps)],
          ["가파른 길 회피",bool(scenario.solo.avoidSteep),bool(scenario.accompanied.avoidSteep)],
          ["최대 경사",scenario.solo.maxSlope===null?"미지정":scenario.solo.maxSlope+"%",scenario.accompanied.maxSlope===null?"미지정":scenario.accompanied.maxSlope+"%"],
          ["최대 거리",scenario.solo.maxDistance===null?"미지정":scenario.solo.maxDistance+"m",scenario.accompanied.maxDistance===null?"미지정":scenario.accompanied.maxDistance+"m"],
          ["경로 결과",outcome(comparison.solo),outcome(comparison.accompanied)],
        ]).map(([label,solo,companion])=><tr key={label}><th scope="row">{label}</th><td>{solo}</td><td>{companion}</td></tr>)}</tbody>
      </table>
      <p>각 이동 방식의 조건은 이동 조건 패널에서 따로 설정할 수 있어요. 동행 여부 자체는 통행 제한을 변경하지 않아요.</p>
    </details>
    <form className="compose" onSubmit={e=>{e.preventDefault();void send();}}>
      <input aria-label="이동 요청" placeholder="이동 요청을 입력하세요" maxLength={1600} value={message} onChange={e=>setMessage(e.target.value)}/>
      <button type="submit" disabled={busy||!message.trim()} aria-label="이동 요청 보내기"><ArrowUp size={18}/></button>
    </form>
    <button className="back-map" onClick={onMap}>지도로 돌아가기</button>
    <p className="chat-privacy">분석에는 현재 메시지와 이전 이동 조건을 전송합니다. 이 앱은 대화를 저장하지 않습니다.</p>
  </section>;
}
