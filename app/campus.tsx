"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Footprints, Layers3, Map as MapIcon, MapPin, MessageCircle, Navigation, RotateCw, X } from "lucide-react";
import CampusMap from "./campus-map";
import { RouteControls } from "./route-controls";
import { MobilityPanel } from "./mobility-panel";
import { MobilitySupportPanel } from "./mobility-support-panel";
import {supportAreaForPosition,supportPosition,type SupportCenter} from "./mobility-support";
import { compareWheelchairRoutes, planRoute } from "./routing";
import { assessWheelchair } from "./wheelchair";
import { resolveTravelPoints, routeInput, type Conditions } from "./mobility-chat";
import { applyExtracted, changePoint, createTravel,profileConditions,recoverSessionPreferences,sessionPreferences,switchProfile, updateConditions } from "./travel-state";
import { PlaceAccessibility } from "./place-accessibility";
import { MetroElevatorPanel } from "./metro-elevator-panel";
import { PlacePicker } from "./place-picker";
import { matchPhase7Landmarks } from "./phase7-landmarks";
import type { ExternalSearchResponse, RouteEndpoint } from "./external-route-types";
import { groupPlaces, type Place, type PlaceGroup } from "./places";
import { accessLabels, CENTER, lanes, types, type Edge, type Network, type Point, type Position } from "./network";

type Pick = "start" | "end";
const titles = {start:"출발지", end:"목적지"};
const defaultFilters = {walk:true, steps:true, unknown:true};
const connectionLabels={verified_osm_topology:"OSM 접속 근거",authoritative_mapped_connection:"공식 연결 자료",
  field_verified_connection:"현장 확인",candidate_connection:"접속 후보",disconnected:"OSM 접속 없음",unknown:"접속 미확인"};
const fieldLabels:Record<string,string>={slope:"경사",kerb:"연석",width:"폭",surface:"노면",smoothness:"노면 상태",
  crossing:"횡단",entrance:"출입구",steps:"계단",ramp:"경사로",barrier:"장애물",elevator:"승강기",
  wheelchair:"휠체어 통행",admission:"보행 허용",access:"보행 허용",elevatorOperation:"승강기 운행",elevatorLevels:"승강기 연결 층"};
function requestFailure(error:unknown){
  return error instanceof DOMException&&error.name==="TimeoutError"?"경로 계산 응답 시간이 초과됐습니다. 다시 조회해 주세요.":
    error instanceof TypeError?"네트워크 연결 문제로 경로를 조회하지 못했습니다. 연결을 확인해 주세요.":
    "경로 API에서 후보를 가져오지 못했습니다. 다시 조회해 주세요.";
}

export default function Campus({kakaoKey}: {kakaoKey: string}) {
  const [data, setData] = useState<Network>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState(0);
  const [filters, setFilters] = useState(defaultFilters);
  const [mobile, setMobile] = useState<"map" | "chat">("map");
  const [pick, setPick] = useState<Pick>();
  const [endpointLabels,setEndpointLabels] = useState<Partial<Record<Pick,PlaceGroup>>>({});
  const [unlinkedPlaces,setUnlinkedPlaces] = useState<Partial<Record<Pick,Place>>>({});
  const [searchPins,setSearchPins]=useState<Place[]>([]);
  const [mapCenter,setMapCenter]=useState<Position>(CENTER);
  const [outdoorScope,setOutdoorScope]=useState<string>();
  const [external,setExternal] = useState<{key:string;pending:boolean;response?:ExternalSearchResponse;error?:string}>();
  const [externalChoice,setExternalChoice] = useState<string|null>();
  const [alternateRequest,setAlternateRequest]=useState<string>();
  const [profileResult,setProfileResult]=useState<{key:string;text:string}>();
  const externalRequest=useRef<AbortController|null>(null);
  const [travel,setTravel] = useState(createTravel);
  const [preferencesReady,setPreferencesReady]=useState(false);
  const [routeChoice,setRouteChoice] = useState(0);
  const [detail, setDetail] = useState<{point?: Point; edge?: Edge}>();
  const [showPublicPoints,setShowPublicPoints] = useState(false);
  const [showPublicWalk,setShowPublicWalk] = useState(false);
  const [showPublicCrossings,setShowPublicCrossings] = useState(false);
  const [supportCenter,setSupportCenter] = useState<SupportCenter>();
  useEffect(()=>{
    let live=true;
    queueMicrotask(()=>{
      if(!live)return;
      try{setTravel(recoverSessionPreferences(sessionStorage.getItem("moduieum.travel.v1")));}catch{}
      setPreferencesReady(true);
    });
    return ()=>{live=false;};
  },[]);
  useEffect(()=>{
    if(preferencesReady)try{sessionStorage.setItem("moduieum.travel.v1",JSON.stringify(sessionPreferences(travel)));}catch{}
  },[travel,preferencesReady]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/network",{signal:controller.signal,cache:"no-store"}).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "보행 데이터를 불러오지 못했습니다.");
      setData(body);
      setRouteChoice(0);
    }).catch((e: Error) => {
      if (!controller.signal.aborted) setError(e.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  },[request]);

  const resetView = useCallback(() => {
    setRouteChoice(0);setExternalChoice(undefined);setAlternateRequest(undefined);
  }, []);
  const select = useCallback((point:Point, slot:Pick, place?:PlaceGroup) => {
    const grouped=place??(point.kind==="building"&&data?groupPlaces([{
      id:point.id,name:point.name,position:point.position,source:point.source,
    }],data.points,data.edges)[0]:undefined);
    if (point.kind==="building"&&!grouped) return;
    setOutdoorScope(undefined);
    setUnlinkedPlaces(places=>({...places,[slot]:undefined}));
    setEndpointLabels(labels=>({...labels,[slot]:grouped}));
    setTravel(state=>changePoint(state,slot,grouped?.node.id??point.id));
    setPick(undefined);resetView();
  }, [data,resetView]);
  const selectUnlinked = useCallback((place:Place, slot:Pick) => {
    const exact=data?.points.find(p=>p.kind==="node"&&p.id===place.entranceId);
    if(exact){
      select(exact,slot,{place,node:exact,meters:0,alternatives:[]});
    }else{
      setOutdoorScope(undefined);
      setEndpointLabels(labels=>({...labels,[slot]:undefined}));
      setUnlinkedPlaces(places=>({...places,[slot]:place}));
      setTravel(state=>changePoint(state,slot));
      setPick(undefined);resetView();
    }
  },[data,select,resetView]);
  const selectSearchPin=useCallback((place:Place)=>{if(pick)selectUnlinked(place,pick);},[pick,selectUnlinked]);
  const chooseProfile = (profile:"solo"|"accompanied") => {
    setTravel(state=>switchProfile(state,profile));resetView();
  };
  const changeConditions = (patch:Partial<Conditions>) => {
    setTravel(state=>updateConditions(state,patch));resetView();
  };
  const acceptConditions = (previous:Conditions,next:Conditions) => {
    setTravel(state=>applyExtracted(state,previous,next));resetView();
  };
  const showMobile = (tab:"map"|"chat") => {
    setMobile(tab);
    requestAnimationFrame(()=>document.getElementById(tab==="map"?"map-title":"chat-title")?.focus({preventScroll:true}));
  };
  const {input,endpoints,result,comparison,wheelchairComparison}=useMemo(()=>{
    const points=data?.points??[];
    const picked={start:points.find(p=>p.id===travel.points.start),end:points.find(p=>p.id===travel.points.end)};
    const {conditions}=travel;
    const resolved=resolveTravelPoints(conditions,points,picked);
    const label=(point:Point|undefined,slot:Pick,explicit:string|null)=>{
      const place=endpointLabels[slot];
      return !explicit&&place&&point&&point.id===place.node.id?{...point,name:place.place.name}:point;
    };
    const endpoints={
      start:label(resolved.start??(conditions.origin===null?picked.start:undefined),"start",conditions.origin),
      end:label(resolved.end??(conditions.destination===null?picked.end:undefined),"end",conditions.destination),
    };
    const input=routeInput(conditions,points,picked);
    const wheelchairComparison=input.ready&&data&&input.options.wheelchairMode
      ? compareWheelchairRoutes(data,input.start.id,input.end.id,input.options) : undefined;
    const result=input.ready&&data
      ? wheelchairComparison&&input.options.wheelchairMode?wheelchairComparison.results[input.options.wheelchairMode]
        : planRoute(data,input.start.id,input.end.id,input.options)
      : undefined;
    const compare=(profile:"solo"|"accompanied")=>{
      const alternative=profileConditions(travel,profile);
      const fields=["wheelchair","avoidSteps","avoidSteep","maxSlope","maxDistance","wheelchairMode","wheelchairType","maxKerbMeters","minWidthMeters"] as const;
      if(fields.every(key=>alternative[key]===conditions[key])) return {conditions:alternative,result};
      const context=routeInput(alternative,points,picked);
      return {conditions:alternative,result:context.ready&&data?planRoute(data,context.start.id,context.end.id,context.options):undefined};
    };
    return {input,endpoints,result,wheelchairComparison,comparison:{solo:compare("solo"),accompanied:compare("accompanied")}};
  },[data,travel,endpointLabels]);
  const route=routeChoice===1?result?.alternative??result?.primary:result?.primary;
  const selectedPlace=(slot:Pick) => {
    const named=slot==="start"?travel.conditions.origin:travel.conditions.destination;
    if(named)return matchPhase7Landmarks(named,true)[0];
    return unlinkedPlaces[slot]??endpointLabels[slot]?.place;
  };
  const routeEndpoint=(slot:Pick):RouteEndpoint|undefined=>{
    const place=selectedPlace(slot), node=endpoints[slot];
    if(place){
      const catalogued=/^phase[78]:/.test(place.id);
      const placeId=/^[a-zA-Z0-9:_-]{1,100}$/.test(place.id)?place.id:undefined;
      return {position:place.position,placeId,entranceId:place.entranceId,
        type:(!catalogued&&!place.entranceId)||place.id==="phase7:yonseiro"?"PLACE_APPROACH":undefined};
    }
    return node?{position:node.position,type:"OUTDOOR_POINT"}:undefined;
  };
  const origin=routeEndpoint("start"), destination=routeEndpoint("end");
  const scopeKey=JSON.stringify({origin,destination});
  const exterior=outdoorScope===scopeKey;
  const mapEndpoint=(slot:Pick,request:RouteEndpoint|undefined):Point|undefined=>{
    const place=selectedPlace(slot);
    return place&&request?{id:place.id,position:request.position,name:place.name,source:place.source,kind:"building"}:endpoints[slot];
  };
  const supportOrigin = selectedPlace("start")?.address ?? (origin ? supportAreaForPosition(origin.position) : "");
  const supportDestination = selectedPlace("end")?.address ?? (destination ? supportAreaForPosition(destination.position) : "");
  const openSupport = () => {
    showMobile("map");
    const panel=document.querySelector<HTMLDetailsElement>("#mobility-support");
    if (panel) {panel.open=true;panel.scrollIntoView({block:"nearest"});panel.querySelector("summary")?.focus();}
  };
  const accessPlace=(slot:Pick):Place|undefined=>{
    const place=selectedPlace(slot),point=endpoints[slot];
    return place??(point&&{id:/^\d+$/.test(point.id)?"osm:node:"+point.id:point.id,
      name:point.name,position:point.position,source:point.source});
  };
  const routePayload=(c:typeof travel.conditions)=>({origin,destination:exterior&&destination?
    {position:destination.position,type:"PLACE_APPROACH" as const}:destination,allowApproach:true,wheelchair:c.wheelchair===true,
    avoidSteps:c.avoidSteps===true,wheelchairMode:c.wheelchair===true?c.wheelchairMode??"balanced":undefined,
    verifiedOnly:c.wheelchair===true&&c.wheelchairMode==="verified",allowDetour:c.allowDetour??undefined,
    walkingAid:c.walkingAid??undefined,maxSlope:c.maxSlope??undefined,maxDistance:c.maxDistance??undefined,
    wheelchairType:c.wheelchairType??undefined,maxKerbMeters:c.maxKerbMeters??undefined,minWidthMeters:c.minWidthMeters??undefined});
  const externalPayload=JSON.stringify(routePayload(travel.conditions));
  const autoAlternate=alternateRequest===externalPayload;
  const compareProfiles=async(signal?:AbortSignal)=>{
    if(!origin||!destination)return "출발지와 목적지를 먼저 선택해 주세요.";
    const profiles=[profileConditions(travel,"solo"),profileConditions(travel,"accompanied")];
    if(profiles.some(c=>c.avoidSteep===true&&c.maxSlope===null))return "비교에 적용할 최대 경사(%)를 입력해 주세요.";
    const bodies=profiles.map(c=>JSON.stringify({...routePayload(c),localOnly:true}));
    const lookup=async(body:string)=>{
      const res=await fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},body,signal});
      if(!res.ok)throw Error("이동 조건을 비교하지 못했습니다.");
      return (await res.json() as ExternalSearchResponse).routes[0];
    };
    const first=lookup(bodies[0]),second=bodies[0]===bodies[1]?first:lookup(bodies[1]);
    const routes=await Promise.all([first,second]);
    const labels=["혼자","동행"];
    return routes.map((r,i)=>r?`${labels[i]} ${r.distance.toFixed(1)}m · 약 ${Math.ceil(r.seconds/60)}분 · ${
      r.movement?.status==="approach_only"?"실외 접근":r.movement?.status==="complete_connected"?"양 끝 접속 근거":"접속 미확인"} · 정보 확보율 ${
      Math.round((r.ranking?.coverage??0)*100)}% · 미확인 거리 ${Math.round(r.unknownRatio*100)}%`:labels[i]+" 후보 없음").join("\n")+
      (routes[0]&&routes[1]&&routes[0].id===routes[1].id?"\n두 조건에서 같은 경로가 1순위입니다.":
        "\n각 프로필에 입력된 조건으로 비교했습니다.");
  };
  useEffect(()=>()=>externalRequest.current?.abort(),[externalPayload]);
  const readyForWheelchair=!!origin&&!!destination&&travel.conditions.wheelchair===true&&
    !(travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null);
  const readyForOutdoor=!!origin&&!!destination&&(exterior||origin.type==="OUTDOOR_POINT"||origin.type==="PLACE_APPROACH"||
    destination.type==="OUTDOOR_POINT"||destination.type==="PLACE_APPROACH")&&
    !(travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null);
  useEffect(()=>{
    if(!readyForWheelchair&&!readyForOutdoor&&!autoAlternate)return;
    const controller=new AbortController();
    externalRequest.current=controller;
    void fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...JSON.parse(externalPayload),localOnly:true}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)])})
      .then(async response=>{
        if(!response.ok)throw new Error();
        const body=await response.json() as ExternalSearchResponse;
        if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,response:body});
      }).catch(error=>{
        if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,error:requestFailure(error)});
      });
    return ()=>controller.abort();
  },[externalPayload,readyForWheelchair,readyForOutdoor,autoAlternate]);
  const shownExternal=external?.key===externalPayload?external:undefined;
  const rankedRoutes=shownExternal?.response?.routes;
  const diagnostics=shownExternal?.response?.diagnostics;
  const hasPartial=!!diagnostics&&(diagnostics.originPartial.length>1||diagnostics.destinationPartial.length>1);
  const displayExternal=externalChoice===null?undefined:
    rankedRoutes?.find(r=>r.id===externalChoice)??(autoAlternate?rankedRoutes?.[1]??rankedRoutes?.[0]:
      readyForWheelchair||readyForOutdoor?rankedRoutes?.[0]:undefined);
  const findExternal=async(localOnly=false)=>{
    externalRequest.current?.abort();
    const controller=new AbortController();
    externalRequest.current=controller;
    setExternalChoice(undefined);
    setExternal({key:externalPayload,pending:true});
    try{
      const response=await fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
        body:localOnly?JSON.stringify({...JSON.parse(externalPayload),localOnly:true}):externalPayload,
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)])});
      const body=await response.json() as ExternalSearchResponse;
      if(controller.signal.aborted)return;
      if(!response.ok){
        setExternal({key:externalPayload,pending:false,error:body.reason??"경로 후보를 조회하지 못했습니다."});
        return;
      }
      setExternal({key:externalPayload,pending:false,response:body});
      if((!route||readyForWheelchair)&&body.routes[0]){
        setExternalChoice(body.routes[0].id);
      }
    }catch(error){
      if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,error:requestFailure(error)});
    }
  };
  const usePlaceRouting=!!origin&&!!destination&&(!endpoints.start||!endpoints.end);
  const missingSlope=travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null;
  const question=usePlaceRouting&&!missingSlope?undefined:
    loading?"보행 데이터를 불러오는 중입니다.":error?"지도 데이터를 다시 불러와 주세요.":input.ready?undefined:input.question;
  const handlePoint = useCallback((point: Point) => {
    setDetail({point});
    if (pick) select(point,pick);
  },[pick,select]);
  const handleEdge = useCallback((edge: Edge) => setDetail({edge}),[]);
  const closePicker = () => {
    const slot=pick;
    setPick(undefined);
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".endpoint-row."+slot+" .endpoint-choice")?.focus());
  };
  const adjoining = useMemo(() => detail?.point?.kind === "node"
    ? data?.edges.filter(e=>e.from===detail.point?.id||e.to===detail.point?.id) ?? [] : [],
    [data,detail]);
  const buildingLink=useMemo(()=>{
    const point=detail?.point;
    return data&&point?.kind==="building"?groupPlaces([{
      id:point.id,name:point.name,position:point.position,source:point.source,
    }],data.points,data.edges)[0]:undefined;
  },[data,detail]);
  const selected = detail?.edge;
  const selectedEvidence=selected&&travel.conditions.wheelchair===true
    ? route?.segments.find(segment=>segment.id===selected.id)?.evidence??assessWheelchair(selected) : undefined;
  const detailName = detail?.point?.name ?? selected?.tags["name:ko"] ?? selected?.tags.name
    ?? (selected ? types[selected.highway] ?? selected.highway : "");
  const typeText = selected ? types[selected.highway] ?? selected.highway
    : detail?.point?.kind === "building" ? "건물"
    : [...new Set(adjoining.map(e => types[e.highway] ?? e.highway))].join(" · ") || "보행 노드";
  const wheelchair = (flag: boolean | null) => flag === null ? "미확인" : flag ? "원본 통행 가능 태그" : "원본 통행 불가 태그";
  const buildingWheelchair = detail?.point?.tags?.wheelchair;
  const wheelchairText = selected ? wheelchair(selected.wheelchair)
    : detail?.point?.kind === "building" ? wheelchair(buildingWheelchair === "yes" ? true : buildingWheelchair === "no" ? false : null)
    : adjoining.length ? [...new Set(adjoining.map(e=>wheelchair(e.wheelchair)))].join(" · ") : "미확인";
  const status = selected?.status ?? detail?.point?.status;
  const statusText = status === "verified" ? "검증됨" : status === "rejected" ? "검증 반려" : "미검증";
  const retry = () => { setLoading(true);setError("");resetView();setData(undefined);setRequest(value=>value+1); };

  return <div className="shell">
    <a href="#planner-title" className="skip-nav">이동 조건과 경로로 건너뛰기</a>
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><Footprints size={22}/></div>
        <div><strong>모두이음</strong><span>캠퍼스 접근성 지도</span></div>
      </div>
      <div className="campus-site"><MapPin size={16}/> 연세대학교 신촌캠퍼스</div>
    </header>
    <div className="mobile-tabs" aria-label="모바일 화면 전환">
      <button aria-pressed={mobile==="map"} aria-controls="map-pane" onClick={()=>showMobile("map")}><MapIcon size={17}/> 지도</button>
      <button aria-pressed={mobile==="chat"} aria-controls="chat-pane" onClick={()=>showMobile("chat")}><MessageCircle size={17}/> AI 채팅</button>
    </div>
    <main className={"workspace mobile-"+mobile}>
      <section id="map-pane" className="map-panel" aria-labelledby="map-title" aria-busy={loading}>
        <CampusMap kakaoKey={kakaoKey} data={data} filters={filters}
          onCenter={setMapCenter}
          searchPins={pick?searchPins:[]} onSearchPin={selectSearchPin}
          supportCenter={supportCenter} onClearSupport={()=>setSupportCenter(undefined)}
          showPublicPoints={showPublicPoints}
          showPublicWalk={showPublicWalk} showPublicCrossings={showPublicCrossings}
          endpoints={[mapEndpoint("start",origin),mapEndpoint("end",destination)]} route={displayExternal ? undefined : route}
          externalRoute={displayExternal} externalAlternatives={rankedRoutes} diagnostics={route ? undefined : diagnostics}
          onPoint={handlePoint} onEdge={handleEdge}/>
        <div className="map-heading">
          <div className="map-heading-icon"><MapIcon size={19}/></div>
          <div><h1 id="map-title" tabIndex={-1}>캠퍼스 보행 지도</h1><p>연세대학교 신촌캠퍼스</p></div>
        </div>
        <div className="legend">
          <div className="legend-title"><Layers3 size={16}/> 지도 범례</div>
          {(Object.keys(lanes) as (keyof typeof lanes)[]).map(key=>
            <button className="filter" key={key} aria-pressed={filters[key]} onClick={()=>setFilters(f=>({...f,[key]:!f[key]}))}>
              <i className={key}/>{lanes[key].label}
            </button>)}
          <button className="filter" aria-pressed={showPublicPoints} onClick={()=>setShowPublicPoints(value=>!value)}>
            공공 출입구·승강기 자료
          </button>
          <button type="button" className="filter" aria-pressed={showPublicWalk} onClick={()=>setShowPublicWalk(v=>!v)}>공공 보행망 후보</button>
          <button type="button" className="filter" aria-pressed={showPublicCrossings} onClick={()=>setShowPublicCrossings(v=>!v)}>공공 횡단보도</button>
          {(showPublicWalk||showPublicCrossings)&&<div className="wheelchair-legend">
            주요 거점 주변 자료 · 출입구 접속과 양쪽 연석은 미확인
            {showPublicWalk&&<><br/><a href="https://data.seoul.go.kr/dataList/OA-21208/A/1/datasetView.do" target="_blank" rel="noreferrer">서울특별시 도보망 · 공공누리 1유형</a></>}
            {showPublicCrossings&&<><br/><a href="https://data.seoul.go.kr/dataList/OA-22906/S/1/datasetView.do" target="_blank" rel="noreferrer">서울특별시 횡단보도 · 기준 2026-03-20</a></>}
          </div>}
          <button type="button" className="filter" onClick={openSupport}>교통약자 이동지원</button>
          {displayExternal&&<div className="wheelchair-legend">
            {displayExternal.source==="phase55"?"로컬 후보 그래프":"외부 보행 후보"}<br/>
            점선은 접근성 정보가 부족한 구간, ! 표시는 접속 미확인 지점
          </div>}
          {route?.uncertainty&&!displayExternal&&<div className="wheelchair-legend"><i/> 명시 가능 구간<br/><i/> 접근성 미확인 구간</div>}
        </div>
        <div className="data-state" role="status">
          {loading ? "보행 데이터 불러오는 중" : error ? <>
            <span>{error}</span><button className="retry" aria-label="데이터 다시 불러오기" onClick={retry}><RotateCw size={15}/></button>
          </> : data?.mode==="snapshot" ? <>
            <span><strong>로컬 OSM 스냅샷</strong><small>{data.reason}</small></span>
            <button className="retry" aria-label="Supabase 다시 조회" onClick={retry}><RotateCw size={15}/></button>
          </> : <span><strong>Supabase 보행 데이터</strong> · {data?.edges.length.toLocaleString("ko-KR")}개 구간</span>}
        </div>
        <div className="attribution"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></div>
        {detail && <aside className="detail" aria-label="선택한 위치 정보">
          <button className="close" aria-label="위치 정보 닫기" onClick={()=>setDetail(undefined)}><X size={19}/></button>
          <strong>{detailName}</strong>
          <dl>
            <dt>경로 유형</dt><dd>{typeText}</dd>
            <dt>휠체어 통행</dt><dd>{wheelchairText}</dd>
            <dt>경사</dt><dd>{selected?.slope != null ? typeof selected.slope==="number" ? selected.slope+"%" : selected.slope : "미확인"}</dd>
            {selected && <><dt>보행 접근</dt><dd>{accessLabels[selected.access] ?? selected.access}</dd></>}
            <dt>데이터 출처</dt><dd>{detail.point?.source ?? selected?.source} · {statusText}</dd>
            {selectedEvidence&&<>
              <dt>휠체어 판정</dt><dd>{selectedEvidence.state==="verified_accessible"?"명시 가능 태그":selectedEvidence.state==="verified_inaccessible"?"통행 제한":"미확인"}</dd>
              <dt>판정 근거</dt><dd>{selectedEvidence.reasons.join(", ")||"명시 가능 태그"}</dd>
              <dt>OSM way ID</dt><dd>{selected?.id.split(":")[0]}</dd>
              <dt>데이터 기준</dt><dd>{selectedEvidence.snapshotAt??"미기록"}</dd>
            </>}
          </dl>
          {detail.point?.kind==="building"&&<PlaceAccessibility key={detail.point.id} title="이 장소"
            place={{id:detail.point.id,name:detail.point.name,position:detail.point.position,source:detail.point.source}}/>}
          {detail.point?.kind==="building"&&data&&!buildingLink&&<p className="route-note">이 건물 주변의 경로용 보행 지점을 찾지 못했습니다.</p>}
          {detail.point && (detail.point.kind==="node"||buildingLink) && <div className="detail-actions">
            <button onClick={()=>select(detail.point!,"start",buildingLink)}>출발지로 선택</button>
            <button onClick={()=>select(detail.point!,"end",buildingLink)}>목적지로 선택</button>
          </div>}
        </aside>}
      </section>

      <aside className="sidebar">
        <section className="planner" aria-labelledby="planner-title">
          <div className="section-top"><div className="section-icon"><Navigation size={18}/></div><h2 id="planner-title" tabIndex={-1}>이동 지점 선택</h2></div>
          <div className="endpoint-fields">
            {(["start","end"] as const).map(slot => <div className={"endpoint-row " + slot} key={slot}>
              <span className="endpoint-dot"><MapPin size={15}/></span>
              <button className="endpoint-choice" aria-expanded={pick===slot} aria-controls={pick===slot?"endpoint-picker":undefined} onClick={()=>setPick(current=>current===slot?undefined:slot)}>
                <b>{titles[slot]}</b><span className="endpoint-summary">
                  <span>{selectedPlace(slot)?.name ?? endpoints[slot]?.name ?? (slot==="start"?travel.conditions.origin:travel.conditions.destination) ?? titles[slot]+"를 선택하세요"}</span>
                  {endpointLabels[slot]&&endpoints[slot]?.name===endpointLabels[slot]?.place.name&&
                    <small>{endpointLabels[slot]?.place.address??"인근 보행 지점"}</small>}
                </span><ArrowRight size={15}/>
              </button>
              {(selectedPlace(slot)||endpoints[slot]||(slot==="start"?travel.conditions.origin:travel.conditions.destination)) && <button className="clear-point" aria-label={titles[slot]+" 지우기"} onClick={()=>{setTravel(state=>changePoint(state,slot));setEndpointLabels(labels=>({...labels,[slot]:undefined}));setUnlinkedPlaces(places=>({...places,[slot]:undefined}));resetView();}}><X size={15}/></button>}
            </div>)}
          </div>
          {pick&&<PlacePicker key={pick} title={titles[pick]} network={data}
            mapCenter={mapCenter}
            onSelect={place=>{select(place.node,pick,place);setDetail(undefined);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".endpoint-row."+pick+" .endpoint-choice")?.focus());}}
            onUnlinked={place=>{selectUnlinked(place,pick);setDetail(undefined);}}
            onClose={closePicker} onSupport={openSupport} onResults={setSearchPins}
            onMap={()=>{showMobile("map");document.getElementById("map-title")?.scrollIntoView({block:"nearest"});}}/>}
          <p className="route-note">장소를 선택하면 지도에 인근 보행 지점을 표시합니다. 건물 출입구까지의 연결은 확인되지 않았습니다.</p>
          <RouteControls
            canCalculate={!missingSlope&&(usePlaceRouting||!!(data&&endpoints.start&&endpoints.end))}
            calculating={shownExternal?.pending===true}
            conditions={travel.conditions} profile={travel.profile} question={question}
            wheelchairComparison={wheelchairComparison} result={result} selected={routeChoice}
            onConditions={changeConditions} onProfile={chooseProfile}
            onSelect={index=>{setRouteChoice(index);setExternalChoice(null);}}
            onCalculate={()=>{
              if(origin&&destination&&(usePlaceRouting||readyForWheelchair||readyForOutdoor||!route)){void findExternal(true);return;}
              setRouteChoice(0);setExternalChoice(null);document.getElementById("route-results-title")?.focus();
            }}/>
          <section aria-label="신촌 보행 후보" className="route-results">
            {displayExternal&&<p className="route-note" role="status"><strong>
              {displayExternal.id===rankedRoutes?.[0]?.id?"추천 경로":"선택한 대안"} · {(displayExternal.distance/1000).toFixed(2)}km
            </strong>{(!displayExternal.originConnected||!displayExternal.destinationConnected)&&
              " · 지도는 계산된 보행망 구간을 표시합니다. 출발지나 목적지까지의 접속은 미확인입니다."}</p>}
            {shownExternal?.pending&&<p role="status">보행 후보를 계산 중입니다.</p>}
            {shownExternal?.error&&<p className="route-note" role="status">{shownExternal.error}</p>}
            {shownExternal?.response?.routes.length===0&&<p className="route-note" role="status">
              {shownExternal.response.reason||"추가 보행 후보를 찾지 못했습니다."}
              {hasPartial&&!route&&" 지도 주황색 점선은 계산된 일부 구간입니다. 출발지와 목적지 사이의 연결과 휠체어 통행은 확인되지 않았습니다."}
            </p>}
            <MetroElevatorPanel />
            {(readyForWheelchair||readyForOutdoor)&&!shownExternal&&<p role="status">보행 후보를 계산 중입니다.</p>}
            {exterior&&<p className="route-note">목적지 주변만 별도로 검색 중입니다. <button type="button" onClick={()=>setOutdoorScope(undefined)}>원래 목적지 조건으로 돌아가기</button></p>}
            <MobilitySupportPanel key={JSON.stringify([supportOrigin,supportDestination,origin?.position,travel.conditions.wheelchair])}
              origin={supportOrigin} destination={supportDestination} position={origin?.position}
              wheelchair={travel.conditions.wheelchair===true}
              notice={shownExternal?.response?.rejectedChecks?.includes("elevatorOperation")?
                "승강기 운행 제한이 기록된 보행 후보를 제외했습니다. 차량 대안을 조회할 수 있습니다.":
                result?.reason==="steps"||result?.reason==="access"||result?.reason==="distance"?
                "선택한 이동 조건에 맞는 보행 경로를 찾지 못했습니다. 차량 대안을 조회할 수 있습니다.":
                travel.conditions.wheelchair===true&&origin&&destination&&(!result?.primary||result.primary.level==="candidate")?
                  "접근성이 확인된 휠체어 경로가 확보되지 않았습니다. 차량 대안도 비교할 수 있습니다.":undefined}
              onMap={center=>{
                if (!supportPosition(center.position)) return;
                setSupportCenter(center);showMobile("map");document.getElementById("map-title")?.scrollIntoView({block:"nearest"});
              }}/>
            <button type="button" className="find-route" onClick={()=>void findExternal()}
              disabled={!origin||!destination||shownExternal?.pending===true||
                (travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null)}>
              {shownExternal?.pending?"후보 조회 중":"외부 보행 후보도 조회"}
            </button>
            <button type="button" className="secondary-action" disabled={!origin||!destination}
              onClick={()=>{void compareProfiles().then(text=>setProfileResult({key:externalPayload,text}))
                .catch(()=>setProfileResult({key:externalPayload,text:"이동 조건 비교 요청에 실패했습니다."}));}}>혼자·동행 경로 비교</button>
            {profileResult?.key===externalPayload&&<pre className="route-note" style={{whiteSpace:"pre-wrap"}}>{profileResult.text}</pre>}
            <p className="route-note">외부 후보 또는 장소 접근성을 조회하면 선택한 위치 좌표를 공급자에게 보낼 수 있습니다.</p>
            {(["start","end"] as const).map(slot=>{
              const place=accessPlace(slot);
              return place&&<PlaceAccessibility key={slot+place.id} title={titles[slot]} place={place} entrance={!!place.entranceId}/>;
            })}
            {shownExternal?.response?.routes.length===0&&<div>
              <button type="button" className="secondary-action" onClick={()=>setPick("end")}>주변 다른 장소 검색</button>
              {!exterior&&destination&&<button type="button" className="secondary-action" onClick={()=>setOutdoorScope(scopeKey)}>목적지 주변 실외 접근만 조회</button>}
            </div>}
            {!!shownExternal?.response?.rejectedChecks?.length&&<p className="route-note">알려진 통행 제약으로 제외한 후보 · {
              shownExternal.response.rejectedChecks.map(key=>fieldLabels[key]??key).join(", ")}</p>}
            {rankedRoutes?.map(candidate=><button key={candidate.id} type="button"
              className="route-card" aria-pressed={candidate.id===displayExternal?.id}
              onClick={()=>{setExternalChoice(candidate.id);}}>
              <strong>{candidate.source==="phase55"?"신촌 로컬 후보":candidate.source==="ors"?"openrouteservice 보행 후보":"Valhalla 보행 후보"} · {candidate.distance.toFixed(1)}m</strong>
              {candidate.role&&<span>{candidate.role} · 약 {Math.ceil(candidate.seconds/60)}분 ({candidate.source==="phase55"?"속도 가정":"공급자 추정"})</span>}
              {candidate.recommendationReason&&<span>{candidate.recommendationReason}</span>}
              {candidate.movement?.status==="approach_only"&&<span>{candidate.movement.destinationEntry==="restricted"?
                "선택 출입구의 이용이 제한됩니다. 지도는 시설 주변까지의 실외 구간을 표시합니다.":
                "목적지 주변까지의 보행 경로입니다. 시설 출입구와 내부 진입은 미확인입니다."}</span>}
              {candidate.movement?.status==="endpoint_unverified"&&<span>보행망까지의 미확인 접속은 지도에 선으로 표시하지 않습니다.</span>}
              {candidate.ranking&&<>
                {candidate.ranking.evidence&&<><span>평가 형상 {Math.round(candidate.ranking.evidence.assessedMeters)}m 기준 · 속성 기록 {Math.round(candidate.ranking.evidence.anyRecordedMeters)}m · 주요 조건 미확인 {Math.round(candidate.ranking.evidence.unresolvedMeters)}m · 현장 통행 미검증</span>
                  <span>{Object.entries(candidate.ranking.evidence.byAttribute).map(([field,value])=>
                    (fieldLabels[field]??field)+" "+(value.ratio===null?"미평가":(value.ratio*100).toFixed(0)+"%")).join(" · ")}</span></>}
                <span>{candidate.ranking.grade}등급 {candidate.ranking.rank}순위 · {candidate.ranking.grade==="A"?"양 끝 접속 근거 있음":"끝점 접속 미확인"} · 점수 {candidate.ranking.score.toFixed(1)} / 100</span>
                <span>정보 확보율 {(candidate.ranking.coverage*100).toFixed(1)}% · 평가상 미확인 거리 {(candidate.ranking.unknownRatio*100).toFixed(1)}%</span>
                <span>주요 미확인 연결부 {candidate.ranking.criticalCount}곳 · 기록된 장애물 표시 {candidate.ranking.observedObstacles}개 구간 · 확인된 요청 조건 위반 0건</span>
                <span>{candidate.ranking.comparisonUncertain?"근거가 부족하거나 점수 차이가 작아 순위 차이는 불확실합니다. ":""}점수는 통행 성공 확률이 아닙니다.</span>
                <span>{candidate.ranking.relativeReason}{candidate.ranking.stability!==null?` 가중치 변경 시 같은 등급 1위 비율 ${Math.round(candidate.ranking.stability*100)}%.`:""}</span>
              </>}
              <span>{candidate.profile==="wheelchair"?"휠체어 조건 프로필":"일반 보행 프로필"}</span>
              {candidate.routeAssessment&&<span>{candidate.routeAssessment.classification==="A"?"요청 접근성 조건에 대한 증거 충족":
                candidate.routeAssessment.classification==="B"?"접근성 미확인 경로 후보":"완전 접속 미확인 · 접근 구간만 표시"}</span>}
              {!!candidate.routeAssessment?.unresolved.length&&<span>조건 확인 필요 · {candidate.routeAssessment.unresolved.map(key=>fieldLabels[key]??key).join(", ")}</span>}
              {candidate.routeAssessment?.unknownDistanceRatio!=null&&<span>요청 조건 미확인 거리 {
                (candidate.routeAssessment.unknownDistanceRatio*100).toFixed(0)}% · 기록된 점검 항목 {
                candidate.routeAssessment.knownChecks}/{candidate.routeAssessment.totalChecks}</span>}
              <span>휠체어 접근성 미확인 {Math.round(candidate.distance*candidate.unknownRatio)}m ({(candidate.unknownRatio*100).toFixed(0)}%)</span>
              <span>출발지 {candidate.lastMeter?connectionLabels[candidate.lastMeter.origin.status]:candidate.originConnected?"OSM 접속 근거":"접속 미확인"} ·
                {" "}목적지 {candidate.lastMeter?connectionLabels[candidate.lastMeter.destination.status]:candidate.destinationConnected?"OSM 접속 근거":"접속 미확인"}</span>
              {(candidate.lastMeter?.origin.alternativeEntrance||candidate.lastMeter?.destination.alternativeEntrance)&&
                <span>같은 시설의 다른 출입구 후보 · 원래 선택 지점까지 시설 내부 접속 미확인</span>}
              <span>계단 {candidate.knownSteps===true?"기록 있음":candidate.knownSteps===false?"자료상 없음":"미확인"}
                {candidate.lastMeter?.destination.entranceToSnapMeters!=null&&!candidate.destinationConnected&&
                  ` · 목적지 출입구와 스냅점 간 ${candidate.lastMeter.destination.entranceToSnapMeters.toFixed(1)}m`}</span>
              {candidate.lastMeter?.destination.documentedOuterWidth&&<span>목적지 외부출입구 목록 폭 {candidate.lastMeter.destination.documentedOuterWidth.meters.toFixed(2)}m · 유효 통과 폭 미확인</span>}
              {!!candidate.unknownItems?.length&&<span>주요 확인 항목 {candidate.unknownItems.map(field=>fieldLabels[field]??field).join(", ")}</span>}
              <span>데이터 기준 {candidate.dataUpdatedAt?.slice(0,10)??"미제공"}
                {candidate.collectedAt&&` · 조회 기록 ${new Date(candidate.collectedAt).toLocaleDateString("ko-KR",{timeZone:"Asia/Seoul"})}`}</span>
              {candidate.warnings.length>0&&<span>{candidate.warnings.join(" · ")}</span>}
              <span>{candidate.attribution}</span>
            </button>)}
          </section>
        </section>
        <MobilityPanel supportAreas={{origin:supportOrigin,destination:supportDestination}} onSupport={openSupport}
          selected={{start:selectedPlace("start")??endpoints.start,end:selectedPlace("end")??endpoints.end}} conditions={travel.conditions} comparison={comparison}
          current={result} externalCandidate={displayExternal??(!result?.primary?rankedRoutes?.[0]:undefined)}
          rankedRoutes={rankedRoutes} routeFailure={shownExternal?.response?.reason}
          onPlace={place=>selectUnlinked(place,"end")}
          onCompare={compareProfiles}
          routeOrigin={origin}
          onDetourAlternative={()=>{changeConditions({allowDetour:true});
            setAlternateRequest(JSON.stringify(routePayload({...travel.conditions,allowDetour:true})));}}
          onRanked={id=>{setExternalChoice(id);showMobile("map");}}
          question={question} onApply={acceptConditions}
          onClear={()=>{setTravel(state=>({...createTravel(),points:state.points}));resetView();}} onMap={()=>showMobile("map")}
          onShow={index=>{setRouteChoice(index);setExternalChoice(null);setDetail(undefined);showMobile("map");}}/>
      </aside>
    </main>
  </div>;
}
