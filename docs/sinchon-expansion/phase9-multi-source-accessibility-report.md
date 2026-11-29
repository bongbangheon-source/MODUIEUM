# 모두이음 Phase 9 확장 검증

서울교통공사 공개 시트에서 신촌역·이대역 엘리베이터 가동 상태를 조회하는 기능을 기존 길찾기 화면에 추가했다. 신규 앱 데이터셋은 OA-15994 하나다. 두 역의 엘리베이터 일곱 대가 조회 시점에 모두 사용가능으로 표시됐다. 시설별 관측 시각과 보행망 연결은 미확인이다.

## 기존 구현과 입력 자료

로컬 Dijkstra, Valhalla 후보, Phase 8 출입구 검증, Kakao 지도·장소 검색, OpenAI 이동 조건 추출, Supabase 지도 스키마와 시뮬레이션을 재사용했다. 기존 Phase 9는 OA-23030 시설 대표점 1,063개를 검색에 연결한다. 시설 CSV 29,153행·12열, CP949/EUC-KR, 좌표 미기록 표지 5,078건, 반복 시설 ID 415그룹이다. 장비 CSV는 CP949, 2,808행, 엘리베이터 864건이다. 개별 관측 시각과 보행 연결 정보는 없다. 같은 OA-15994의 CSV와 공개 시트는 동일 공급자의 자료이므로 독립 관측으로 합산하지 않았다. [기존 Phase 9 분석](phase9-public-accessibility-integration-report.md) · [승강기 CSV 감사](../../data/phase1/sinchon-expansion/phase9/metro_elevator_status_supplement.json)

## 제공처별 접근

| 제공처 | 설정과 실조회 |
| --- | --- |
| 서울 열린데이터광장 OA-15994 | `SEOUL_OPEN_DATA_API_KEY` 설정 확인. `SeoulMetroFaciInfo` 공개 HTTP 샘플은 INFO-000. HTTPS 연결 실패로 키 인증 미확인. 서울시 웹 공개 시트 HTTPS에서 역별 필터 두 건 성공 |
| 서울 열린데이터광장 OA-23030 | 기존 서울시 시설 목록 CSV 사용. API 서비스 호출 주소·인증 미확인. 시설 대표점과 설치 확인을 분리 |
| 공공데이터포털 15092317 | `DATA_GO_KR_SERVICE_KEY` 설정 확인. 공식 HTTPS 기구표 조회 예제는 HTTP 403, 응답 코드 30. 개별 활용 권한 확인 필요 |
| accessibility.cloud | `ACCESSIBILITY_CLOUD_APP_TOKEN` 설정 확인. 신촌 반경 800m, 25건 상한, HTTPS 호출 한 건 HTTP 200. 휠체어 속성 4건, 입구 0건, 기존 네 거점과 확정 일치 0건 |
| 기존 공급자 | Kakao, OpenAI, Supabase 설정 확인. 이번 확장에서 새 인증 테스트를 수행하지 않음 |

OA-15994는 JSON/XML 등의 형식과 시작·종료 행을 받는다. 공식 명세의 갱신주기는 매시이고 개별 관측 시각은 응답에 없다. OA-23030은 한국사회보장정보원 원천의 서울지역 목록이다. 전국 원천 API의 기구표 조회는 XML, `serviceKey`, `wfcltId`를 사용한다. 전국 표준데이터와 화장실 추출 자료도 후보이며, 이번 확장에서 보행시설·지하 연결망·출입구 좌표의 개별 API 인증 및 라이선스 검증은 완료되지 않았다. [OA-15994 API](https://data.seoul.go.kr/dataList/OA-15994/A/1/datasetView.do) · [OA-23030](https://data.seoul.go.kr/dataList/OA-23030/S/1/datasetView.do) · [전국 상세 API](https://www.data.go.kr/data/15092317/openapi.do) · [전국 표준데이터](https://www.data.go.kr/data/15100058/standard.do) · [accessibility.cloud 명세](https://github.com/sozialhelden/accessibility-cloud/blob/main/app/docs/json-api.md)

## A–L 구현 가능성

| 기능 | 상태 | 근거와 공백 |
| --- | --- | --- |
| A 승강기 상태 | 구현, 2역 | 공개 시트 검증. 조회 시각 제공, 시설 갱신 시각 없음 |
| B 장애 기반 재탐색 | 현장 검증 필요 | 필수 장비와 경로 엣지의 연결 근거 없음 |
| C 계단 없는 출입구 | 현장 검증 필요 | 출입구 번호·층은 확보. 출입구까지 보도 연결과 단차 미확인 |
| D 장소 접근성 필터 | 일부 | 기존 장소 검색·상세 조회 가능. 확정 매칭 부족 |
| E 출입구 길찾기 | 일부 | 기존 확인 접속 재사용. 이대역 1번·서강대 정문 미해결 |
| F 사용자 조건 평가 | 기존 구현 | 수동·전동, 경사·단차·폭 제한. 장비 상태의 경로 적용 근거 없음 |
| G 조건 기록률 | 기존 구현 | 구간별 조건 정보와 미확인 거리. 현장 통행 확률 미산정 |
| H 데이터 공백 | 일부 | 기존 OD 재검증 완료. 신규 연결 확인 0건 |
| I 사진 제보 | 범위 미완료 | 저장·검증 흐름 이번 확장에서 테스트하지 않음 |
| J 출처·시각 | 구현 | 승강기 표시 및 기존 경로·장소 정보 유지 |
| K 갱신 | 일부 구현 | 역별 5분 메모리 캐시, 실패 30초, 6초 타임아웃. 공개 시트 변경 가능 |
| L AI 근거 설명 | 일부 | 기존 이동 조건 처리 재사용. 승강기 카드 정보를 AI 답변에 전달하는 기능 미구현 |

승강기 정보는 역 코드, 원본 장비명, 연결 층, 위치, 가동 상태, 공급자, 조회 시각을 유지한다. 중복 장비는 역·이름·위치·층 기준으로 묶고 상태가 충돌하면 미확인이다. 에스컬레이터, 좌표 없는 장비의 지도 핀, 확인되지 않은 출입구 연결은 제외한다. 외부 조회 실패는 상태 패널에 표시하고 길찾기는 독립적으로 작동한다.

## 회귀 검증과 공백

A는 기존 양 끝 OSM 접속이 있는 후보, B/E는 이대역 1번 출구 접속 미확인, C/D는 서강대 정문 접속 미확인이다. 저장된 형상 재생에서 A–E 일반 형상 5/5, 양끝 접속 근거 1/5, 현장 확인 0/5였다. 기존 34개 OD의 일반 후보 18/34, 기존 프로필 15/34, 양끝 접속 15/34, 휠체어 후보 5/34, 접근성 확인 0/34였다. 새 승강기 정보로 경로 판정이 개선된 건수는 0건이다. 이대역 외부 2·6번과 신촌역 외부 4·6번 자료는 각각 이대역 1번과 신촌역 3번 출구의 접속 근거가 아니다. [OD 결과](../../data/phase1/sinchon-expansion/phase9/phase9_route_assessment_results.json) · [Phase 8 대비](../../data/phase1/sinchon-expansion/phase9/phase9_benchmark_comparison.json)

Node 테스트 78건, Python 테스트 12건, lint, Next.js 빌드, TypeScript 검사 통과. 신규 테스트는 장비 종류, 미확인 상태, 응답 누락·다른 역·429를 확인한다.

로컬 프로덕션 서버에서 두 역 선택 메뉴가 렌더링됐고, 조회 API는 두 역에 HTTP 200, 미지원 역에 HTTP 400을 반환했다. 모바일 브라우저 상호작용은 이번 변경에서 다시 확인하지 않았다.

변경 파일은 `app/campus.tsx`, `app/metro-elevator-panel.tsx`, `app/metro-elevators.ts`, `app/api/metro-elevators/route.ts`, `tests/phase9-metro.test.mjs`, 이 보고서와 Phase 9 검증 산출물이다. 운영 DB, 활성 그래프, 환경 키, 배포 설정에는 변경을 적용하지 않았다. 다음 단계에서 15092317 활용 승인, 승강기와 출입구의 식별자 연결, 이대역 1번과 서강대 정문 현장 검증이 필요하다.
