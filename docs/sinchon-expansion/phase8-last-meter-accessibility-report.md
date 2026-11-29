# 모두이음 신촌 생활권 8단계 출입구·접근성 검증

**판정은 CONDITIONAL PASS다.** 서울시와 서울교통공사 공공자료를 실제 확보해 OSM 출입구와 구분해서 연결했다. 이대역 1번 출구와 서강대 정문의 보행 접속을 입증할 새 형상은 없었다. A–E 일반 보행 후보 **5/5**, 양쪽 출입구에 대한 OSM 접속 근거 **1/5**, 현장 검증 휠체어 경로 **0/5**를 각각 기록했다. 신규 연결과 알려진 통행 제약 위반은 각각 **0건**이다.

## 기존 기준선과 확보 자료

[4단계](phase4-uncertainty-routing-report.md), [5단계](phase5-report.md), [5.5단계](phase5_5-opensidewalks-report.md), [6단계](phase6-routing-optimization-report.md), [7단계](phase7-multi-engine-routing-report.md)의 보고서와 기준 파일을 대조했다. 7단계 Valhalla Directions는 실제 요청 10/10 성공, 형상 20개, 후보 검증 통과 19개, 중복 2개, 조사 구간 34개로 일치했다. ORS 실호출은 0건이었다. 8단계는 이 기록을 로컬로 재생했다.

| 자료 | 실제 열람·다운로드와 조인 범위 |
| --- | --- |
| 서울시 보행자 출입구 OA-21699 | SHP·정의서 다운로드 성공. DBF 16,786행·29필드, WGS84 경위도, 2022년 조사 기반 단발성 자료. 정의서 미리보기는 14,454행이다. ID·시설 식별자·좌표·출입 유형·문폭 코드·경사로·단차·요일별 개방값을 확인했다. 문폭은 코드 구간이며 빈 칸은 미기록이다. 출구·정문 명칭에 정확히 맞는 행은 없었다. 공공누리 제1유형. |
| 서울시 장애인편의시설 OA-23030 | 공식 화면의 대상어 조회와 Open API 필드 정의를 확인했다. 이름·주소·시설 유형·식별자·좌표가 반환됐다. 반환 필드에서 경사로·승강기·편의시설 설치 여부를 확인할 수 없었다. 일 단위 갱신 표기, 서울시의 이용 제한 없음 표기. 서강대 시설점은 정문 좌표로 승격하지 않았다. |
| 서울교통공사 승강기 15044261 | 공개 CSV 868행. 2026-09-01 기준으로 이대역 실내 B2–B1 승강기와 출구 2·6 인근 지상–B1 승강기가 기록됐다. 신촌역 출구 4·6 인근 승강기가 기록됐다. 지상 위치 좌표와 보도 접속 형상은 없었다. 목록에서 찾지 못한 출구의 시설 유무는 미확인이다. |
| 서울교통공사 외부출입구 캐노피 15082999 | 공개 CSV 1,447행. 2026-08-31 기준 이대역 1번 외부출입구 폭 2.47m, 신촌역 3번 4.10m를 역·노선·출구 번호로 대조했다. 원본의 외부출입구 목록 폭이며 유효 통과 폭과 접속 geometry는 미확인이다. |
| 서울시 지하도상가 OA-21213·편의시설 OA-21212 | 이대 134번 구역의 공개 표에서 노드 12개·지하 링크 11개를 확인했다. 노드 `56267`은 OSM 출구 1 좌표에서 약 8.89m 떨어지고 링크 `103021`로 지하 노드에 연결된다. 출구 번호·층·지상 보도 접속은 미기록이다. 2020년 편의시설 자료의 승강기 점 `105709`은 약 35m 떨어져 있으며 출구 1 연계나 현행 운영의 근거는 없다. 두 자료는 포털의 이용허락범위 제한 없음 표기다. |
| 서강대 캠퍼스 배치도·방문 안내 | 공식 배치도의 정문 표식과 남문·후문 구분을 확인했다. 방문 안내에서 정문 방향을 확인했지만 보행 게이트 좌표·보도 접속·개방 시간·유효 폭은 확인하지 못했다. 지도 이미지나 형상을 복제하지 않았다. |
| OpenStreetMap | 공식 API 4건 모두 HTTP 200. 이대역 출구 node v6와 포함 way, 이대·서강 인근 지도 표본을 수집했다. 5.5단계와 같은 OSM ID로 확인 가능한 소스와 갱신 시각을 구분했다. 주변 접근성 태그 206건을 원문 값·단위·출처로 남겼다. |

공식 자료·참조 출처 12건을 확인했다. 공공시설·출입구 관측 23건은 시설, 역 내부, 지정된 출구 또는 목록의 범위로만 연결했다. 좌표가 없는 자료는 빈 값으로 보존했다. 다운로드 해시, 이용 조건, 필드 및 인증 필요 여부는 인벤토리에 기록했다. 목록과 준공·현장 점검은 서로 다른 시점의 자료다. [출처 인벤토리](../../data/phase1/sinchon-expansion/phase8/data_source_inventory.json) · [공공 관측](../../data/phase1/sinchon-expansion/phase8/public_accessibility_data.json)

공식 원본. [서울시 보행자 출입구](https://data.seoul.go.kr/dataList/OA-21699/S/1/datasetView.do) · [서울시 장애인편의시설](https://data.seoul.go.kr/dataList/OA-23030/S/1/datasetView.do) · [승강기 목록](https://www.data.go.kr/data/15044261/fileData.do) · [외부출입구 캐노피](https://www.data.go.kr/data/15082999/fileData.do) · [지하도 링크·노드](https://data.seoul.go.kr/dataList/OA-21213/S/1/datasetView.do) · [지하 편의시설](https://data.seoul.go.kr/dataList/OA-21212/S/1/datasetView.do) · [서강대 공식 배치도](https://new-cms.sogang.ac.kr/bbs/history/2474/109470/download.do) · [OSM 출처 및 ODbL](https://www.openstreetmap.org/copyright)

## 출입구와 마지막 접속

장소 대표점, 확인된 출입구, 공급자 스냅점, 접속 그래프 노드와 실제 접속 형상을 독립 필드로 저장했다. 장소가 여러 입구를 가지면 입구마다 출처·층·접속·운영 시간을 보존한다. UI에서 동일 시설과 층 이름이 OSM에 명시된 GN관 2층·과학관 지하 1층·첨단관 1층의 입구 쌍을 선택할 수 있다. 같은 층의 출입구를 가진 시설에서도 그래프 연결 요소가 다를 수 있다. 더 가까운 노드나 다른 층 입구를 임의로 잇지 않는다.

| 접속 판정 | 필요한 근거 |
| --- | --- |
| `verified_osm_topology` | 출입구의 OSM ID와 허용된 그래프 접속 노드 ID 일치 |
| `authoritative_mapped_connection` | 공식 출처의 접속 geometry와 양 끝점 일치 |
| `field_verified_connection` | 관측 시각과 현장 출처가 붙은 접속 geometry |
| `candidate_connection` | 출입구는 식별했으나 접속 또는 공급자 스냅점과의 직접 연결이 미확인 |
| `disconnected` | 조회한 그래프의 단절, 층 충돌 또는 명시 통행 제약 근거 |
| `unknown` | 실제 출입구 위치나 식별 근거 부족 |

0.25m 위치 일치는 이미 확인된 접속과 공급자 형상 스냅을 비교할 때만 사용한다. 물리적 접속을 만드는 임계값은 아니다. 사이트 오픈 시간은 Asia/Seoul 기준으로 명시 닫힘, 단순 요일·시간표, 24시간을 판정한다. 공휴일·복합 규칙·자료 누락은 미확인이다. 닫힘·접근 제한·층 불일치와 사용자가 지정한 계단·휠체어 제한은 비용으로 상쇄하지 않는다.

- **이대역 1번 출구** OSM `3404904818`은 최신 공식 조회에서 부모 way 0개다. 저장한 Valhalla 끝점은 출구에서 약 **0.98m** 떨어졌지만, 출구의 가장 가까운 후보 그래프 노드 `13891755868`은 약 **67.29m** 떨어져 있다. 해당 출구에 이르는 보도 접속을 찾지 못했다. OA-21699의 반경 100m 내 한 건은 약 65.13m 떨어진 대현문화공원 보조출입구다. 서울교통공사 외부출입구 폭 2.47m는 유효 통과 폭으로 사용하지 않았다. [OSM 포함 way 조회](https://api.openstreetmap.org/api/0.6/node/3404904818/ways.json)
- **서강대 정문**의 Kakao POI `10043389`는 위치 참조점이다. 저장한 공급자 끝점은 약 **4.56m** 떨어져 있다. 기존 OSM `9958202193`은 이 참조점에서 약 **15.92m** 떨어진 진단 접근점이다. 공식 자료의 정문 표식은 확인했으나 실제 보행 게이트와 차량 게이트의 구분 및 보도 접속은 미확인이다. OA-21699에서 반경 100m 안에 조사 행이 없었으며, OA-23030의 학교 대표 시설점도 출입구로 사용하지 않았다.

이대·서강 두 범위의 최신 OSM 표본과 기존 보행 후보를 대조했다. 원본 수집 범위와 종류 제한 때문에 새로 보이는 비보행 객체를 신규 매핑으로 집계하지 않았다. 새로 입증된 보행 way·접속은 0개다. [출입구 판정과 스냅 비교](../../data/phase1/sinchon-expansion/phase8/last_meter_validation.json) · [보행 접속 근거](../../data/phase1/sinchon-expansion/phase8/entrance_evidence.csv) · [접속 조사 지도](../../data/phase1/sinchon-expansion/phase8/last_meter_gaps.geojson)

## 34개 외부 선형 구간과 접근성 평가

원본 OSM의 근처 way, 로컬 그래프 포함 여부, 끝점과 층을 다시 대조했다. 도로 중심선 표현 차이 가능 22개, 출입구 접속 공백 8개, 입체교차 검토 4개다. 조사 우선순위는 P1 16개, P2 11개, P3 7개다. 각 행에서 거리·원본 way·잠정 유형·근거·반영 결정을 보존했다. 세 유형 모두 조사 분류이며 신규 연결로 반영한 구간은 없다. [34개 조사 CSV](../../data/phase1/sinchon-expansion/phase8/missing_segment_review.csv) · [근거 있는 연결 레이어](../../data/phase1/sinchon-expansion/phase8/validated_connections.geojson)

물리 관측, 연결 근거, 통과 판정, 정보 불확실성을 별도 필드로 관리한다. 관측에는 소스 ID·유형·URL·수집·관측·갱신 시각·단위·검증 방법을 저장하며 모르는 항목은 비워 둔다. 일반 통로, 횡단, 출입구, 계단, 승강기별 적용 항목이 다르다. 일반 보행로에 연석 미기록 벌점을 부과하지 않으며 횡단과 출입구에서는 연석을 확인 대상으로 둔다. 수치 연석은 mm·cm·m를 환산하고 연석 형태만 확인되면 부분 기록으로 취급한다. 서로 양립하지 않는 관측은 충돌로 남긴다. 외부 형상의 평행 근접은 긍정적 접근성 자료를 승계하는 근거가 아니다.

`U(e)=ΣwᵢUᵢ/Σwᵢ`의 기본 가중치는 적용 가능한 항목별 1이다. 자료 없음 또는 충돌은 1, 범위·형태만 기록된 경우는 0.5, 필요한 정보의 기록은 0이다. 적용 가능한 사실이 없다면 미확인 1을 사용한다. 시설 외부출입구 폭 2.47m·4.10m는 유효 폭과 다른 속성으로 보존하며 통과 판정에 합치지 않는다. 기존 `C(P)=Σd(e)[1+αU+βM+γX]`에서 U를 경로 거리로 가중한다. 로컬과 외부 후보의 공통 제약을 먼저 적용하고, 양 끝점 연결 근거, 비용, 최단 대안, 정보가 더 많은 대안을 비교한다. 대안 형상은 중복 제거한다. 정보 완성도와 접속 및 휠체어 통과 판정은 분리한다. [관측·출처 레코드](../../data/phase1/sinchon-expansion/phase8/accessibility_evidence.json) · [불확실성 분석](../../data/phase1/sinchon-expansion/phase8/accessibility_uncertainty_analysis.json)

## 경로 재검증과 파라미터

| 경로 | 일반 보행 추천 거리 | 출발·도착 보행 접속 |
| --- | ---: | --- |
| A 연세대 정문–신촌역 3번 | 557.288961m, 로컬 | OSM 근거 양쪽 |
| B 신촌역 3번–이대역 1번 | 819.943m, Valhalla 7단계 기록 | 이대역 OSM 단절 |
| C 신촌역 3번–서강대 정문 | 609m, Valhalla 7단계 기록 | 정문 접속 미확인 |
| D 연세대 정문–서강대 정문 | 1,113m, Valhalla 7단계 기록 | 정문 접속 미확인 |
| E 연세대 정문–이대역 1번 | 1,151.943m, Valhalla 7단계 기록 | 이대역 OSM 단절 |

일반·휠체어 프로필의 A–E 추천 ID와 거리는 이전 결과를 유지했다. 휠체어 후보로 표시된 형상에는 현장 확인 자료가 없었다. 적용 항목 중 하나 이상 미확인인 구간은 추천 5건에서 거리 기준 100%다. 이는 7단계의 휠체어 상태 미확인 평균 약 99.82%와 정의가 다르다. 기존 접근성 모드와 명시적 제한은 유지했다. 케이스별 시간·근거·실패 이유는 JSON에 저장했다. [A–E](../../data/phase1/sinchon-expansion/phase8/ae_route_results.json) · [경로 순위 비교](../../data/phase1/sinchon-expansion/phase8/route_ranking_comparison.json)

신규 실제 장소 OD **34쌍**은 7단계 서비스 9쌍·6단계 홀드아웃 18쌍과 중복 0이다. 일반 27, 휠체어 7이며 카페·식당·캠퍼스·시설 출입구·다층 및 다중 입구 사례를 포함했다. 로컬 평가에서 후보와 양쪽 OSM 접속 근거가 있는 경로는 각각 **15/34(44.1%)**, 현장 확인 및 OSM 휠체어 확인 전용은 각각 **0/34**다. 다중 입구 3쌍 중 2쌍에서 로컬 경로를 계산했다. 로컬 제약 위반은 0건이다. 로컬 평균 4.55ms, p95 23.11ms를 기록했다. 외부 의존률·오류율·전체 네트워크 응답 시간은 이 표본에서 미측정이다. [신규 OD 결과](../../data/phase1/sinchon-expansion/phase8/service_benchmark_results.json)

저장된 외부 후보에 민감도 24개를 재생했다. 순위 패턴 2종, Pareto 15행은 저장 후보에 대한 기술 통계다. 새 접속 또는 독립적인 현장 라벨이 없어 기존 홀드아웃을 학습에 사용하지 않았다. 파라미터는 **α=1, β=0, γ=0, δ=제한 없음**을 유지했다. [파라미터 재검증](../../data/phase1/sinchon-expansion/phase8/optimization_recheck.json)

## 공급자 안정성과 운영

단계적 ORS·Valhalla 요청, 타임아웃, 성공 캐시, 동시 요청 제한, 공급자 실패 시 로컬 후보 보존을 유지했다. 429 뒤에는 `Retry-After`를 해석해 해당 공급자에 1~120초 정지 시간을 적용하며 헤더가 없으면 30초다. 모의 응답에서 429 두 번째 요청은 상류에 보내지 않았다. 401·타임아웃·다른 공급자 성공을 각각 확인했다. 7단계 10건은 기록 재생이며 이번 단계에 데모 새 경로 요청과 부하 시험은 없었다. ORS는 현재 HeiGIT 호스트와 서버 전용 키 설정을 사용하며 이번 단계도 인증된 실호출은 없었다. [안정성 검증](../../data/phase1/sinchon-expansion/phase8/provider_reliability_report.json) · [Valhalla 공식 데모 이용 정책](https://valhalla.github.io/valhalla/) · [ORS 공식 주소](https://ask.openrouteservice.org/t/url-api-openrouteservice-org-removed/8189)

자체 Valhalla는 타일 생성과 업데이트 시점을 통제할 수 있고 운영비와 장애 대응은 직접 부담한다. 관리형 공급자는 계약·쿼터와 공급자 갱신에 의존한다. 로컬·외부 혼합 방식은 자체 그래프 신선도와 공급자 데이터 시점을 각각 관리하며 외부 장애에도 로컬 결과를 제공한다. 이번에 운영 인프라를 배포하지 않았다.

## 화면, 테스트와 재실행

후보 UI는 거리·예상 시간·추천 이유·엔진·양 끝점 접속 상태·계단·미확인 거리와 주요 항목·데이터 시점을 표시한다. 지도에서 구간 정보 부족은 점선, 접속 미확인 끝점은 별도 표식으로 그린다. 스냅점과 출입구를 연결하는 선은 생성하지 않는다. 기존 AI는 조건을 추출하고 계산 결과를 표시한다. 지도·채팅·가상 경사로 계산 흐름을 유지했다. 현재 코드에서 기존 가상 승강기 구현은 확인되지 않아 해당 기능의 회귀는 미검증으로 기록한다.

Python 9건, Node 62건, lint·타입 검사·프로덕션 빌드를 통과했다. 브라우저에서는 실제 카카오 SDK를 로드해 외부 후보 선을 확인했다. SVG 대체 지도에서는 목적지 미연결 표식, 2.47m 외부출입구 목록 폭과 유효 폭 미확인 문구, 모바일 레이아웃을 확인했다. 브라우저에 표시된 경로는 7단계 실응답의 로컬 재생이다. AI 조건 추출의 모의 성공, 503 시 수동 선택도 확인했다. OpenAI 실호출은 하지 않았다. 외부 공급자를 끈 빌드에서 A는 557.288961m, B는 끝점 실패 및 출발지 쪽 부분 형상 45점을 반환했다. [브라우저 회귀 증거](../../data/phase1/sinchon-expansion/phase8/browser_verification.json)

- 기존 `app/api/external-routes/route.ts`, `external-providers.ts`, `external-validation.ts`, 검색 입력·응답 타입, `campus.tsx`, `campus-map.tsx`, 지점 선택에 연결했다. 신규 `app/entrance-evidence.ts`, `accessibility-evidence.ts`, `phase8-endpoints.ts`, `phase8-facilities.ts`와 집중 테스트를 추가했다. [변경 전 백업](phase8-backup/)
- [GIS 변환](../../scripts/build_sinchon_phase8_evidence.mjs), [34 OD와 A–E 검증](../../scripts/benchmark_sinchon_phase8.mjs), [공급자 검사](../../scripts/check_phase8_provider_reliability.mjs). 원본, 활성 그래프, 기존 키와 운영 DB는 변경하지 않았다.
- [현장 조사 체크리스트](../../data/phase1/sinchon-expansion/phase8/field_verification_checklist.md)는 실제 접속 노드, 지상·지하 층, 계단·경사로·승강기, 연석 높이, 유효 폭, 장애물, 통행 가능 시간과 사진 위치를 정리한다. 두 미해결 거점과 P1 16개 구간의 현장 연결 증거 확보 후 파라미터를 다시 검토한다.

```powershell
node scripts/build_sinchon_phase8_evidence.mjs
node scripts/benchmark_sinchon_phase8.mjs
node scripts/check_phase8_provider_reliability.mjs
python -B -m unittest discover -s tests
npm.cmd test
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

