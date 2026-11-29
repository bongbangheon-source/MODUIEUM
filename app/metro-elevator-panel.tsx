"use client";

import { useState } from "react";
import type { MetroElevatorResult, MetroStation } from "./metro-elevators";
import type { StationPublicData } from "./station-public-data";
import type { CanopyExit } from "./public-data-portal";

type StationReply=Omit<StationPublicData,"exits">&{exits:(StationPublicData["exits"][number]|CanopyExit)[];
  canopyMode:"api"|"snapshot";canopyCollectedAt:string|null};

export function MetroElevatorPanel() {
  const [station, setStation] = useState<MetroStation>("0240");
  const [data, setData] = useState<MetroElevatorResult>();
  const [facilities, setFacilities] = useState<StationReply>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setPending(true);
    setFailed(false);
    setData(undefined);
    setFacilities(undefined);
    try {
      const [metro, stationData] = await Promise.allSettled(
        ["/api/metro-elevators","/api/station-facilities"].map(async path => {
          const response = await fetch(path + "?station=" + station,{cache:"no-store"});
          if (!response.ok) throw new Error();
          return response.json();
        }));
      if (metro.status === "fulfilled") setData(metro.value);
      else setFailed(true);
      if (stationData.status === "fulfilled") setFacilities(stationData.value);
    } finally {
      setPending(false);
    }
  }

  return <details className="route-provenance">
    <summary>지하철 이동편의시설 · 엘리베이터 가동 상태</summary>
    <label>역 선택{" "}<select disabled={pending} value={station} onChange={event => {
      setStation(event.target.value as MetroStation);
      setData(undefined);
      setFacilities(undefined);
      setFailed(false);
    }}>
      <option value="0240">신촌역 2호선</option>
      <option value="0241">이대역 2호선</option>
    </select></label>{" "}
    <button type="button" className="secondary-action" disabled={pending} onClick={() => void load()}>
      {pending ? "조회 중" : "상태 조회"}
    </button>
    <div role="status">
      {failed && <p>승강기 가동 상태를 확인하지 못했습니다.</p>}
      {data && <>
        <p>서울교통공사 · 조회 {new Date(data.fetchedAt).toLocaleString("ko-KR", {timeZone: "Asia/Seoul"})} (한국시간) · 개별 시설 갱신 시각 미제공</p>
        {data.elevators.length ? <ul>{data.elevators.map(elevator =>
          <li key={JSON.stringify([elevator.name, elevator.location, elevator.levels])}>
            {elevator.location ?? elevator.name} · {elevator.levels ?? "연결 층 미확인"} · {elevator.status}
          </li>)}</ul> : <p>엘리베이터 자료가 없습니다.</p>}
        <p>출입구에서 보행로까지의 연결은 별도 확인이 필요합니다. <a href={data.source}>자료 출처</a></p>
      </>}
      {facilities && <>
        <h3>장애인화장실</h3>
        {facilities.restrooms?.length ? <ul>{facilities.restrooms.map(item => <li key={item.id}>
          {item.location ?? "역사 내 위치 미기록"} · {item.gate ?? "게이트 위치 미기록"} · {item.hours ?? "개방 시간 미기록"}
          {" · 자료 기준 "}{item.dataDate ?? "미기록"}
        </li>)}</ul> : <p>{facilities.restrooms === null ? "화장실 정보 조회 실패" : "공개 목록에서 해당 역의 화장실을 찾지 못했습니다."}</p>}
        <p>화장실까지의 보행 연결과 현재 이용 상태 미확인. <a href={facilities.sources.restrooms}>화장실 출처</a></p>
        <h3>출입구 공사 공지</h3>
        {facilities.closures?.length ? <ul>{facilities.closures.map((item,i) => <li key={i}>
          {item.location ?? "공사 위치 미기록"} · {item.active && item.exit ? "폐쇄 공지 기간에 해당" : "폐쇄 범위 또는 기간 확인 필요"}
          {" · "}{item.starts ?? "시작일 미기록"} ~ {item.ends ?? "종료일 미기록"}
          {item.reason && " · " + item.reason}{item.detour && " · 공지의 우회 안내 " + item.detour}
        </li>)}</ul> : <p>{facilities.closures === null ? "폐쇄 공지 조회 실패" : "조회한 목록에 해당 역의 현재 폐쇄 공지가 없습니다."}</p>}
        <a href={facilities.sources.closures}>공사 공지 출처</a>
        <h3>외부출입구 대장</h3>
        <p>{facilities.canopyMode==="api"?"공공데이터포털 API":"저장 대장 자료"}
          {facilities.canopyCollectedAt&&" · 조회 "+new Date(facilities.canopyCollectedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</p>
        {facilities.exits.length > 0 ? <>
          <ul>{facilities.exits.map(exit => <li key={exit.id}>{exit.exit}번 출구 · 캐노피 {exit.canopy ?? "미기록"} · 기록된 외부 폭 {
            typeof exit.width==="number"?exit.width+"m":"미확인"} · {exit.date??"기준일 미기록"}
            {"conflict" in exit&&exit.conflict&&" · 대장 값 충돌"}
            {" · "}<a href={exit.source}>출처</a></li>)}</ul>
          <p>현재 유효 통행 폭과 단차는 미확인입니다.</p></> : <p>공개 대장에 일치하는 출입구가 없습니다.</p>}
        <p>휠체어리프트 설치 및 가동 정보 미확인.</p>
      </>}
    </div>
  </details>;
}
