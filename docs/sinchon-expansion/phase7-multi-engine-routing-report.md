# 모두이음 신촌 생활권 7단계 다중 엔진 라우팅

**판정은 PASS다(외부 후보 제공 기준).** FOSSGIS Valhalla에서 신촌 A–E의 실응답을 받고 모두이음 검증을 적용했다. 일반 보행 후보 제공률은 **1/5에서 5/5**로 늘었다. OSM 진입점까지 연결 근거가 있는 쌍은 **1/5**이고 현장 검증된 휠체어 경로는 **0/5**다.

## 기준선과 연결 진단

[4단계](phase4-uncertainty-routing-report.md), [5단계](phase5-report.md), [5.5단계](phase5_5-opensidewalks-report.md), [6단계](phase6-routing-optimization-report.md)의 구현과 실제 파일을 대조했다. 기준선의 홀드아웃은 15/18, A–E는 1/5였다. 170개 파라미터를 평가했던 6단계 균형 정책을 비교 기준으로 사용했다. 5.5단계 OSM 스냅샷 시각은 2026-11-29 22:30:21 KST다.

DNS는 두 호스트 모두 정상 조회됐다. 기본 실행 환경의 HTTPS는 curl 7과 HTTP 000으로 실패했다. 승인된 HTTPS 재시험에서 FOSSGIS `/status`는 HTTP 200을 반환했고, HeiGIT의 `/health`는 HTTP 404로 서버까지 도달했다. HeiGIT 공식 Directions 호스트는 `api.heigit.org/openrouteservice`이고 기존 `api.openrouteservice.org`는 2026-11-24에 종료됐다. ORS 실제 Directions 키는 작업 폴더와 실행 프로세스에 없었다. ORS 일반·휠체어 각각 5건은 설정 없음 상태로 기록했고 실제 요청을 보내지 않았다. [연결 진단](../../data/phase1/sinchon-expansion/phase7/provider_connection_diagnostics.json) · [HeiGIT 공식 주소 공지](https://ask.openrouteservice.org/t/url-api-openrouteservice-org-removed/8189)

FOSSGIS Valhalla의 상태 버전은 `3.9.3-4d8b206`, 타일 갱신 시각은 2026-11-29 19:52:02 KST였다. 2026-11-30 00:32 KST에 공개 장소 좌표만 사용해 A–E의 일반 보행·휠체어 비용 프로필을 각 1회 호출했다. 실제 10건 모두 HTTP 200, 총 20개 geometry를 반환했다. 개별 라우트가 그래프 빌드 버전을 제공하지 않는 경우 버전 필드는 null로 보존했다. 상태 응답의 타일 시각은 별도 출처다.

로컬 대안도 확인했다. Docker CLI, Valhalla CLI, osmium 및 로컬 PBF를 찾지 못했다. 기존 Overpass JSON은 선별 객체와 일부 기하를 저장한 자료다. Valhalla 타일 구축에는 완전한 참조를 가진 지역 OSM PBF와 실행 환경이 필요하다. 로컬 구축과 대용량 다운로드는 진행하지 않았다. [Valhalla 설치와 공개 데모 정책](https://valhalla.github.io/valhalla/)

## 엔진 지원과 런타임

| 엔진 | 사용 범위 |
| --- | --- |
| 모두이음 | 5.5단계 후보와 기존 TypeScript 경로 계산을 사용한다. 6단계 방식으로 근거 확장 후보를 검사하며 현 입력의 신규 엣지는 0개다. |
| ORS | `foot-walking`과 `wheelchair`에 GeoJSON·대안을 요청할 수 있다. 표면·경사 분류·waytype을 해석하고 계단 분류를 사용한다. OSM ID/통행 제한 extra는 지원하는 프로필에서만 요청한다. `maximum_incline`(%), `maximum_sloped_kerb`(m), `minimum_width`(m)는 wheelchair 제한이며 실측 응답 필드가 아니다. ORS 실응답은 미측정이다. |
| Valhalla | `costing: pedestrian`과 `pedestrian.type: wheelchair`를 사용한다. 공식 문서의 `walkway_factor`, `sidewalk_factor`, `step_penalty`, `use_hills`는 비용 설정이다. 휠체어 옵션은 비용 선호로 기록한다. 실제 OSRM 형식 응답은 WGS84 LineString, 미터, 초와 대안을 제공했다. |

공식 참고. [ORS 응답 구조](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/requests-and-return-types) · [ORS 옵션](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options) · [ORS extra 항목](https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/) · [Valhalla 요청·실패 코드](https://valhalla.github.io/valhalla/api/route/api-reference/)

앱의 **신촌 보행 후보 조회**는 기존 카카오 장소·지도 선택과 이동 조건을 사용한다. 장소 표점과 확인된 OSM 진입점 ID를 분리한다. 서버는 스냅샷과 근거 확장 경로를 검사한 뒤 명시 요청을 받으면 ORS, 다음으로 Valhalla를 조회한다. 겹치는 경로를 걸러 기존 로컬 결과와 구분된 후보 카드를 표시한다. 외부 공급자가 실패해도 기존 로컬 경로, AI 조건 입력과 수동 변경, 가상 램프 UI를 사용할 수 있다. 확인 전용 모드에서는 검증 근거 없는 외부 보행 경로를 제공하지 않는다. 유효 후보가 없으면 출입구 접속이나 공급자 상태를 안내한다. 단절 시 계산 가능한 부분 경로는 서버 진단 응답에 분리하며 이어지는 전체 경로로 렌더링하지 않는다. A–E의 부분 경로는 진단 자료에도 기록했다.

네트워크 계약은 출발·도착 WGS84 경도·위도, 공급자와 프로필, 형상, 거리·시간, 출처, 그래프 버전, 시각, 접근성 근거, 경고와 검증 자료 참조를 사용한다. 지도 렌더러는 카카오 `LatLng`에만 위도·경도 순서로 넘긴다. 요청당 기본 4.5초, 성공 캐시 30초, 공급자당 동시 실행 기본 2개, 자동 재시도 기본 0회다. 공개 데모를 설정하면 동시 1건, 시작 간 최소 1.1초, 식별 헤더를 적용한다. 429, 인증, HTTP·네트워크·타임아웃은 별도 상태다. 런타임 로그에는 공급자·성공 여부·시간만 남기며 시험 데이터 파일에는 공개 거점 좌표와 정규화 자료를 기록했다. 인증 헤더와 키는 저장하지 않았다.

FOSSGIS 공개 데모에는 사용량과 공정 이용 정책이 있다. 이번 범위는 저빈도 A–E 시험이다. 120개 OD 및 서비스형 테스트는 로컬로 계산했다. 공개 배포에는 제공자의 공지 절차와 식별자 또는 별도 인스턴스가 필요하다. 유료 가입이나 과금은 발생시키지 않았다. [공개 데모 정책](https://valhalla.github.io/valhalla/) · [ORS 호스팅 제한](https://giscience.github.io/openrouteservice/hosted-api-restrictions)

## 검증·단절·중복 처리

- 좌표 범위와 점 개수, 방향, 끝점 150m 이내, 긴 좌표 점프, geometry 길이와 공급자 값의 차이, 과도한 우회를 검증한다. 공급자의 스냅점과 직접 확인한 진입점을 각각 남긴다. 확인된 진입점과 스냅점이 0.25m 이내인 경우에도 그 판정 범위는 OSM 형상 일치다.
- 각 선분의 방향과 근접 보행로를 비교한다. 8m 근접은 조사 지표다. 공급자 OSM way ID가 로컬과 일치하고 형상 근거도 있을 때 긍정적인 로컬 속성을 승계한다. 평행 도로·반대편 보도·입체교차에 대한 공간 근접은 동일 way 증거가 아니다. 549개 원본 통행 제한 구간을 검증 인덱스에만 사용했다. 근거 충돌, 로컬 자료 누락, 공급자 자료 누락, 일치, 확인 불가를 분리했다.
- 계단, 경사, 노면, 연석, 제한, 폭, 횡단, 출입구의 실제 누락은 unknown이다. 일치하는 원본에서도 명시 제한과 역방향 통행 제한을 우선 확인한다. D의 휠체어 프로필 대안 1개는 로컬 계단·통행 제약으로 제외됐다. 검증을 통과한 경로에서 알려진 강제 제약 위반은 0건이다.
- 검증 통과 19개 중 **2개(10.5%)**를 중복으로 숨겼다. 끝점과 양방향 geometry 중첩률을 비교하고 서로 다른 명시 way를 구분했다. 최저비용·최단거리·불확실성 최소 역할에서 같은 형상을 반복하지 않는다.
- 로컬 기준과 매칭되지 않았거나 근거가 약한 선형 구간 **34개**를 별도 조사 레이어로 기록했다. 주변 OSM way ID와 거리도 남겼다. 실제 새 보행 연결로 추가한 구간은 0개다. [검증 상세](../../data/phase1/sinchon-expansion/phase7/route_candidate_validation.json) · [누락 조사 후보](../../data/phase1/sinchon-expansion/phase7/missing_network_segments.geojson)

## A–E와 나머지 벤치마크

| 구간 | 로컬·확장 | 통합 일반 보행 후보 | 통합 휠체어 프로필 후보 | 진입점 |
| --- | --- | ---: | ---: | --- |
| A 연세대 정문 → 신촌역 3번 출구 | 557.288961m | 557.29m (로컬) | 557.29m (로컬) | OSM 양 끝점 접속 근거 |
| B 신촌역 3번 출구 → 이대역 1번 출구 | 끝점 미확인 | 819.94m | 833.94m | 이대역 접속 미확인 |
| C 신촌역 3번 출구 → 서강대 정문 | 끝점 미확인 | 609m | 615m | 정문 접속 미확인 |
| D 연세대 정문 → 서강대 정문 | 끝점 미확인 | 1,113m | 1,113m | 정문 접속 미확인 |
| E 연세대 정문 → 이대역 1번 출구 | 끝점 미확인 | 1,151.94m | 1,145.94m | 이대역 접속 미확인 |

B–E는 Valhalla 후보 거리다. 이대역 OSM `3404904818`의 실제 통과 가능한 접속과 서강대 카카오 POI `10043389`의 정확한 정문 접근은 입증되지 않았다. 외부 공급자의 스냅점 이후 연결을 만들어 붙이지 않았다. 외부 형상 20개 중 16개는 한 쪽 이상의 OSM 진입점 연결 근거가 미확인이다. 검증 통과 외부 일반 후보의 평균 접근성 미확인 비율은 약 **99.76%**다. Valhalla 10회 평균 **687ms**, p95 **1,550ms**이며 이는 공급자 요청 시간이다. 전체 UI 왕복 시간의 통계는 산출하지 않았다. [A–E별 거리·시각·접속·출처·형상](../../data/phase1/sinchon-expansion/phase7/ae_route_results.json) · [경로 출처 대조 CSV](../../data/phase1/sinchon-expansion/phase7/route_provider_comparison.csv)

동일 OD 120쌍의 자체·확장 일반 보행은 **109/120(90.8%)**, 휠체어 후보는 **89/120(74.2%)**였다. 6단계 홀드아웃 일반 및 휠체어 후보는 각각 **15/18**을 유지했다. OSM 확인 전용은 두 표본에서 모두 0건이다. 지하철–카페·식당, 정문, 건물 및 계단 포함 유형의 실제 OSM 서비스형 표본은 자체 **4/9**다. 이 표본은 6단계 홀드아웃과 분리했다. 120개와 서비스형 표본의 외부·통합 비율은 미측정이다. [전체 검증 지표](../../data/phase1/sinchon-expansion/phase7/route_coverage_comparison.json) · [서비스형 OD](../../data/phase1/sinchon-expansion/phase7/service_od_benchmark.csv)

## 6단계 파라미터 재검증

`C(P)=Σd[1+αU+βM+γX]`를 유지했다. 외부 형상은 구간별로 계산하고 U는 접근성 미확인도를 기록한다. M은 연결 근거 미확인과 별도이며, 실측 X가 없으면 unknown으로 남겨 점수상 추가 부담만 부여하지 않는다. 이 정규화는 위험과 통행 성공 확률의 추정이 아니다. A–E에서 실후보에 24개 설정의 민감도를 재실행해 순위 결과 2종과 Pareto 행 15개를 얻었다. 독립 외부 코호트와 실측 접근성 라벨이 없어 반복 검증을 통한 새 최적값 선정은 보류했다. `α=1, β=0, γ=0, δ=제한 없음`을 유지했다. [파라미터 재검증](../../data/phase1/sinchon-expansion/phase7/optimization_recheck.json)

## 회귀·재실행과 산출물

Python 9건, Node 58건은 통과했다. 공급자 429·인증·타임아웃, 오류 격리, geometry 좌표 순서와 거리(m)·시간(초) 단위, 프로필 구분, 스냅, 중복, 명시 접근 제한, 불확실성, 기존 Dijkstra·휠체어 모드·AI 조건·가상 시뮬레이션이 포함된다. 실응답과 [오프라인 검증](../../data/phase1/sinchon-expansion/phase7/mock/geometry_validation.json)을 구분했다. lint, 타입 검사, 프로덕션 빌드를 통과했다. 브라우저의 신촌역–이대역 선택에서 기존 장소·네트워크는 픽스처를 사용하고 라우팅은 Valhalla 실호출로 처리했다. HTTP 200과 819.943m·43점 형상, 목적지 접속 미확인 안내, 데스크톱·모바일 레이아웃을 확인했다. 클릭부터 대체 지도 표시까지 2.66초였다. 카카오 SDK는 이 시험에서 차단했으며 실제 카카오 베이스맵 표시는 별도 미검증이다. 공급자를 끈 프로덕션 빌드에서 A는 557.288961m 로컬 경로를 유지했다. B는 끝점 실패와 출발지 쪽 45점 부분 경로를 반환했고 목적지 쪽 형상은 비워 뒀다. [브라우저 실호출 검증](../../data/phase1/sinchon-expansion/phase7/live/browser_smoke.json)

- 신규 공급자, geometry 검증, 서버 라우트, 후보 그래프 조회, 지역 장소, UI 표시 타입을 `app/`에 추가했다. 기존 카카오 지도, 앱 장소 선택, AI 결과 설명, Next.js 데이터 파일 추적에는 필요한 부분만 연결했다. 수정 전 파일은 [백업](phase7-backup/)에 보존했다. 운영 Supabase, 활성 그래프, 기존 환경 파일, 배포는 변경하지 않았다.
- [실응답 JSON](../../data/phase1/sinchon-expansion/phase7/live/provider_calls.json), [공급자 형상](../../data/phase1/sinchon-expansion/phase7/external_route_results.geojson), [후보 대조 CSV](../../data/phase1/sinchon-expansion/phase7/route_candidate_comparison.csv), [실험 설정](../../data/phase1/sinchon-expansion/phase7/phase7_config.json). 형상은 OSM 출처와 공급자 출처를 제공한다. [OSM 저작권과 ODbL](https://www.openstreetmap.org/copyright)

```powershell
node scripts/benchmark_sinchon_phase7.mjs
python -B -m unittest discover -s tests
npm.cmd test
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

저장된 실응답으로 벤치마크를 다시 실행하면 공급자 호출을 추가하지 않는다. 설정한 공급자의 실호출만 수행하려면 `node scripts/probe_sinchon_phase7.mjs --configured`를 쓴다. 공식 데모 시험은 이용 정책을 확인한 뒤 `--fossgis-demo`를 명시한다. 현장 확인 우선순위는 이대역과 서강대의 실제 진입점, 횡단·연석·계단·통행 제한, 그리고 34개 조사 구간의 OSM 근거다.
