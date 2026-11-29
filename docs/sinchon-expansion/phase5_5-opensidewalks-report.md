# 모두이음 신촌 생활권 5.5단계

**판정은 CONDITIONAL PASS다.** 보도를 별도 형상으로 구분하고 연결성 진단 및 경로 회귀를 검증했다. 일반 보행 A–E는 1/5 성공했다. 이대역 1번 출구와 서강대 정문의 실제 보행 접속이 미확인이다.

## 1–5단계 확인

| 단계 | 읽은 자료와 이번 작업의 기준 |
| --- | --- |
| 1 | [통합 보고서](phase1-combined-report.md). 초기 보행 그래프 7,847노드·8,247엣지로는 주요 경로를 계산할 수 없었다. |
| 2 | [확장 그래프](phase2-report.md). 기준 OSM 시각 2026-11-29 13:30:21 UTC, 원본 8,110객체. 연세대–신촌역 A 경로가 처음 계산됐다. |
| 3 | [거점 검증](phase3-report.md). 이대역·서강대 주변 지상 참조점과 실제 출입구·정문을 구분했다. |
| 4 | [휠체어 불확실성](phase4-uncertainty-routing-report.md). Dijkstra와 휠체어 모드 4개를 이번 후보 검증에 재사용했다. |
| 5 | [접근 제한 정제](phase5-report.md). 제한 엣지 440개를 제외한 21,342엣지 중 3,543개가 보행 허용 미확인이었다. 실제 5단계 산출물을 기준으로 비교했다. |

확장 원본과 `processed/`, `phase3/`, `phase5/`의 누적 자료를 대조했다. `scripts/build_walk_network.py`의 WGS84 거리 계산·연결 요소 분석, 3단계 그래프 검증, 5단계 접근 제한 판정 및 기존 `app/routing.ts`를 재사용했다.

## AccessMap과 OpenSidewalks

AccessMap은 보도·횡단을 구분하고 오르막·내리막 한도, 높은 연석·계단, 도로 노출 등의 조건을 개인별로 조정한다. 모두이음 후보는 보행 연결, 보행 허용, 휠체어 판정, 정보 불확실성을 각기 기록한다. 이번 변경은 기존 비용 가중치를 그대로 사용한다. [UW AccessMap 공식 소개](https://tcat.cs.washington.edu/accessmap/)

공식 OpenSidewalks 스키마 README에서 **0.3**(2026-01-27)과 머신 스키마의 버전 식별자를 확인했다. Core Node는 문자열 `_id`를 갖는 점이다. 방향을 가진 Core Edge는 `_id`, `_u_id`, `_v_id`로 끝점 노드를 참조한다. 선의 교차가 연결을 만들지 않는다. 횡단이 차도 표면을 건너고 보도 중심선까지 연결 보행로가 이어지는 모델에서, 명시된 연석은 횡단 끝점의 속성이다. Core Zone은 다각형과 연결 노드 참조 `_w_id`를 사용하며, 선언한 노드 사이 이동이 가능하다는 의미가 있다. Adjacent Entity는 경로 그래프 밖의 주변 시설이다. [공식 프로젝트](https://github.com/OpenSidewalks) · [스키마 정의](https://github.com/OpenSidewalks/OpenSidewalks-Schema) · [0.3 머신 스키마](https://raw.githubusercontent.com/OpenSidewalks/OpenSidewalks-Schema/main/opensidewalks.schema.json)

| 공식 개념 | OSM 입력과 모두이음 후보 |
| --- | --- |
| Node | OSM ID와 좌표를 공유하는 끝점. 원본 태그와 OSM 버전을 확인할 수 있으면 보존하고, 분기점·출입구·연석·장벽·횡단·승강기를 구분한다. |
| Edge | 원본 way의 연속한 두 OSM 노드를 참조한다. 기존 ID·거리·방향 태그를 보존하고 `edgeType`, `pedestrianAccess`, `wheelchairAccessibility`, 표면 상태와 횡단 유형을 추가했다. |
| Zone | `area=yes`의 광장·보행자 공간은 외곽과 내부 동선의 근거가 추가로 필요하다. 이번에는 내부 완전 연결이 확인된 Zone을 생성하지 않았다. |
| Adjacent Entity | 건물 외곽, 울타리, 벽, 차량 도로, 장벽을 조사할 때 참고한다. 검토 레이어에서 위치·제외 근거를 보며, 입구가 그래프에 닿는지는 별도 판단한다. |

산출물은 **모두이음 내부 GeoJSON**이다. OpenSidewalks 표준 내보내기와 스키마 인증은 별도 작업이다. `footway=sidewalk`으로 별도 매핑된 보도만 보도로 분류한다. `sidewalk=*`가 달린 차량 도로 중심선은 도로 유형으로 유지한다. 모형은 실제로 매핑된 `footway=link`가 연석·출입구 노드에 닿을 때 `curb_connector` 또는 `entrance_connector`로 분류할 수 있다. 해당 분류 조건을 만족하는 원본 엣지는 이번 표본에 없었다.

## 후보 그래프와 필터

| 항목 | 5단계 | 5.5단계 |
| --- | ---: | ---: |
| 노드 | 20,835 | 17,484 |
| 엣지 | 21,342 | 17,799 |
| 연결 요소 | 606 | 441 |
| 최대 연결 요소 노드 | 15,526 | 13,454 |
| 고립 노드 | 0 | 0 |
| 동일 끝점 쌍을 가진 복수 엣지 | 3 | 2 |
| 계단 엣지 | 1,464 | 1,464 |
| 휠체어 원본 태그 미확인 / no / yes | 21,327 / 14 / 1 | 17,784 / 14 / 1 |

별도 보도 2,468, 일반 보행로 12,371, 횡단 926, 보행자 전용 150, 차량 공유 도로 395, 계단 1,464, 유형 미분류 25개다. 미분류 25개는 `highway=cycleway`에서 `foot=designated`가 명시된 엣지다. 유형과 보행 허용 필드를 독립적으로 유지한다. 출입구 노드 320, 연석 노드 2개가 후보에 포함됐다. 수치 경사와 단차는 남은 엣지 전체에서 미기록이다. 연석 후보 위치는 점 단위 원본 태그로 보면 된다. 출처와 기존 검증 상태는 그대로 보존했다.

5단계 방식대로 명시 통행 제한·조건부·검증 거부를 배제하고, 보행 허용 근거가 있는 구간만 포함했다. 대표적으로 지정 보행로, 보행이 명시된 도로, 공유도로 근거가 있는 유형이다. 미확인 `service` 3,543엣지는 검토 레이어에 분리했다. 제외 way 검토의 주요 미확인 유형은 `residential` 1,252개, `service` 997개, `corridor` 334개, `pedestrian` 68개다. 다각형 외곽, 도로에만 달린 보도 태그, 접근 근거와 층 정보가 부족한 실내 구간은 연결로 승격하지 않았다.

휠체어 판정에 엣지와 양 끝점의 연석 태그를 사용한다. 높이 단위 없는 값은 m, 명시된 mm·cm·m는 환산한다. **5cm 초과**는 기존 휠체어 모드에서 제외하는 보수적 프로젝트 기준이다. 현장 설치 기준이나 개인별 장비의 한계값은 아니다. 높이가 없는 높은 연석은 미확인으로 둔다. 명시적 통행 제한은 금지로 처리한다. 불확실성 점수는 기존 미보정 OSM 근거 휴리스틱이다. 실제 통행 성공 확률을 의미하지 않는다.

## 토폴로지 진단

| 진단 유형 | 기존 공유 연결 | 검토 | 제외 |
| --- | ---: | ---: | ---: |
| A 가까운 단절 끝점 | 0 | 540 | 0 |
| B 횡단 끝점의 보행로 접속 | 743 | 61 | 0 |
| C 출입구·정문 접속 | 320 | 132 | 6 |
| D 기존 필터·보행 허용 재검토 | 0 | 6,476 | 0 |
| E 다른 층·입체교차 표식 | 0 | 0 | 33 |
| F 제한·장벽 | 0 | 104 | 67 |

`verified_connection`은 명시 OSM 접속, `candidate_connection`은 검토, `rejected_connection`은 연결 후보 제외를 뜻한다. 이 판정은 현장 조사나 휠체어 통행 검증의 등급이 아니다. D에는 way와 분리 엣지의 기록이 모두 있어 서로 다른 way 수로 해석할 수 없다. E는 공유 ID 없는 선분 내부 교차 중 층·레이어·교량·터널 근거가 있는 대상을 찾는다. A는 기본 설정 2/5/10/15m에서 각각 19/66/242/540쌍이다. 거리 임계값은 진단에만 사용했다. **새 연결 0개.** B의 743개는 기존 공유 노드를 재확인한 기록이며, 연석 램프 설치 여부는 별도 근거가 필요하다.

## 끝점 조사

- **이대역 1번 출구** `3404904818`는 원본과 5단계 직접 조회에서 접속 way가 0개였다. 노드 v6은 출구 번호와 유형을 담고, 층·높이·연석·접근 정보는 미확인이다. 반경 150m 표본에는 보도 12엣지와 일반 보행로 4엣지, 연결 요소 4개, 검토 way 28개가 있다. 해당 범위의 후보 그래프에서 횡단·연석을 찾지 못했다. 기존 진단점 `13891755868`은 약 67.3m 떨어진 way `1524071516`의 점이며, 새 후보의 요소 427에 있다. `13663812073`은 약 193m 떨어진 별도 지상 참조점이다. 출구는 `candidate_connection`으로 유지했다. [OSM 출구](https://www.openstreetmap.org/node/3404904818) · [5단계 조회 근거](phase5-report.md)
- **서강대 정문**은 대학의 공식 캠퍼스 배치도 및 방문 안내에서 위치를 확인했다. 기존 카카오 POI `10043389`는 로컬 진단 참조이며 경로 형상으로 쓰지 않았다. 반경 150m에 OSM 출입구·문 후보 9개, 보도 51엣지, 일반 보행로 83엣지, 횡단 23엣지, 검토 way 27개가 있다. 이 중 공식 정문의 보행 통로, 운영 제한과 휠체어 통과 근거를 확정할 수 없었다. 약 4.6m 떨어진 서비스 도로 쪽 `1846382829`는 후보 그래프에서 제외됐다. 진단용 `9958202193`은 후보의 요소 1에 있고 way `533500678`과 `541475561`을 공유한다. 공식 정문 끝점은 `candidate_connection`으로 유지했다. [대학 캠퍼스 배치도](https://scec.sogang.ac.kr/fro_end/img/brochure_251113.pdf) · [대학 방문 안내](https://new-cms.sogang.ac.kr/econ/2721/subview..do) · [카카오 POI](https://place.map.kakao.com/10043389)
- **연세대 정문** `5799952872`와 **신촌역 3번 출구** `3404915395`의 연결 요소는 모두 1이다. 연세대 정문은 way `123432894`, 신촌역 3번 출구는 계단 `1436159555`와 일반 보행 연결 `1436159562`를 실제로 공유한다. 반경 150m에서 각각 횡단 엣지 51·45개가 있지만 연결된 연석 태그는 이 두 표본에서 확인되지 않았다.

OSM 상세 재조회에는 5단계에 확보한 직접 API 응답(2026-11-29 14:42:51 UTC)을 재사용했다. 이번 웹 도구의 이대역 way API 직접 열람은 실패했다. 재조사 시 기존 [Overpass 쿼리](sinchon-pedestrian.overpassql)를 사용해 각 거점 반경 150m에서 보도·횡단 way와 공유 점의 태그·버전·층을 수집한다. [특정 OSM 노드의 포함 way 조회](https://api.openstreetmap.org/api/0.6/node/3404904818/ways.json) 결과와 현장 선형 연결을 대조한다. 이대역은 지상과 개찰구 쪽 층, 서강대는 정문 보행 통로 양 끝점과 운영 시간을 별도로 기록한다. 외부 지도나 공공 측량 자료로 보강할 때는 원본 및 파생 데이터 재배포 조건을 먼저 확인한다. [OSM 저작자 표시 및 ODbL](https://www.openstreetmap.org/copyright)

## A–E 경로와 교내 회귀

| 경로 | 일반 | 계단 회피 | 휠체어 확인 전용 | 불확실성 최소 | 균형 | 거리 우선 |
| --- | --- | --- | --- | --- | --- | --- |
| A 연세대 정문–신촌역 3번 출구 | 성공 | 성공 | 미확인 | 후보 | 후보 | 후보 |
| B 신촌역–이대역 1번 출구 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 |
| C 신촌역–서강대 정문 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 |
| D 연세대 정문–서강대 정문 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 |
| E 연세대 정문–이대역 1번 출구 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 | 끝점 |

A에서 성공한 5개 모드는 거리가 모두 **557.288961m**, 노드 **43**, 엣지 **42**, 계단 **0**이다. 휠체어 정보 미확인 거리는 **557.288961m**(100%), 점수는 **0.950076**이다. 확인 전용은 `unverified`, B–E는 `endpoint`다. A 일반 경로와 교내 `4421562840 → 4421552537`(**18.666677m**)는 거리와 엣지 순서 모두 5단계와 일치한다. 30건 개별 경로의 거리, 계단, 불확실성, 기존 엣지 비교를 저장했다. [경로 검증](../../data/phase1/sinchon-expansion/phase5_5/route_validation.json)

## 실행과 파일

```powershell
python -B -m scripts.build_sinchon_phase55
node scripts/check_sinchon_phase55_routes.mjs
python -B -m unittest discover -s tests
npm.cmd test
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

Python 9건, Node 36건, lint·타입 검사·빌드를 통과했다. 자동 검증은 원본 엣지 참조, 후보/제외 분리, 입체교차, 연석 제한, AI 조건 전달, 모드 선택, 가상 경사로와 원본 그래프 불변성을 포함한다. Next.js의 `/api/network` 로컬 조회는 HTTP 200, 응답 모드는 `snapshot`이었다. 브라우저에서 SDK 차단 시 대체 지도, 경로 모드, 미확인 상세, AI 성공 응답으로 인한 모드 전환, AI 503 처리 및 모바일 화면을 확인했다. AI 응답은 테스트 픽스처를 사용했다. 카카오 실제 SDK 화면은 20초 제한 내 표시되지 않았다. OpenAI 실호출과 원격 Supabase 조회 성공은 이번 검증 범위에서 확인하지 못했다.

- 변환·설정 ([Python](../../scripts/build_sinchon_phase55.py), [거리 설정](../../scripts/sinchon_phase55.json))과 [경로 검증 스크립트](../../scripts/check_sinchon_phase55_routes.mjs).
- [휠체어 연석 판정](../../app/wheelchair.ts), [원본 백업](phase5_5-backup/wheelchair.ts.bak), [구조 테스트](../../tests/test_sinchon_phase55.py), [연석 테스트](../../tests/phase55-kerb.test.mjs).
- [노드](../../data/phase1/sinchon-expansion/phase5_5/pedestrian_nodes.geojson), [엣지](../../data/phase1/sinchon-expansion/phase5_5/pedestrian_edges.geojson), [보도 중심 레이어](../../data/phase1/sinchon-expansion/phase5_5/sidewalk_network.geojson), [횡단 연결](../../data/phase1/sinchon-expansion/phase5_5/crossing_connections.geojson).
- [연결 진단](../../data/phase1/sinchon-expansion/phase5_5/connection_candidates.geojson), [보행 허용 검토](../../data/phase1/sinchon-expansion/phase5_5/walking_access_review.geojson), [진단 근거 CSV](../../data/phase1/sinchon-expansion/phase5_5/connection_evidence.csv), [그래프 검증](../../data/phase1/sinchon-expansion/phase5_5/network_validation.json), [경로 검증](../../data/phase1/sinchon-expansion/phase5_5/route_validation.json). 개발용 시각 검토는 QGIS 등에 이 GeoJSON을 불러오는 방식이다.

## Supabase 적용 전 확인 사항

후보 파일은 `phase5_5/`에 격리했다. 기존 UI·활성 그래프·운영 DB·환경변수는 그대로 사용한다. 적용 시 그래프 버전을 별도 키로 두고 `(dataset_id, osm_node_id)`와 `(dataset_id, edge_id)`를 유일하게 관리한다. 엣지의 양 끝점 FK에 같은 데이터셋을 강제한다. OSM과 현장 검증의 출처·시각·검증 상태를 승계하고, 보행 허용 미확인과 휠체어 미확인에 독립 속성을 둔다. 공개 읽기와 서버 수정 RLS를 분리하고 스테이징에서 참조 무결성 및 경로·권한을 확인한다. 이후 승인된 활성 버전 포인터 전환과 이전 버전 포인터 롤백을 검증한다. 배포에서 `© OpenStreetMap contributors`와 ODbL 링크를 표시한다. [OSM 라이선스 및 표시 요구](https://www.openstreetmap.org/copyright)

다음 검증의 우선순위는 이대역 1번 출구의 지상 접속과 서강대 정문의 실제 보행 통로를 조사해, 좌표·노드 ID·층·횡단과 연석·통행 제한을 연결 증거로 남기는 것이다. 증거 확보 후 A–E 전 모드를 재실행한다.
