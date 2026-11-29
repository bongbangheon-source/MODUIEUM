# 기존 프로젝트 점검

기준은 2026-11-29 KST, `C:\모두이음` 작업공간이다. `git status --short`는 Git 저장소를 찾지 못했다. 따라서 미커밋 파일 목록을 Git으로 확인할 수 없었다. 기존 앱, 환경변수 및 DB에는 쓰기를 하지 않았다.

| 영역 | 코드에서 확인한 상태 |
| --- | --- |
| 프런트엔드 | 잠금 파일 기준 Next.js 16.4.6, App Router. `app/layout.tsx`와 `app/page.tsx`가 레이아웃과 단일 화면 진입점을 제공한다. `campus.tsx`가 지도·장소 선택·채팅·경로·시뮬레이션을 연결한다. |
| 지도 | `network.ts` 중심 경도 126.9386, 위도 37.5658. `campus-map.tsx` 초기 Kakao level 4. 보행 엣지마다 Polyline을 생성한다. SDK 실패 시 로컬 SVG 대체 지도를 표시한다. `globals.css`의 760px 분기에서 모바일 지도/채팅 전환을 적용한다. |
| 검색 | `place-picker.tsx`와 `GET /api/places`. 서버의 Kakao REST 키로 장소 키워드 검색(반경 2,000m)을 수행한다. 숫자와 한글이 있는 질의에는 주소 조회도 시도한다. 앱에서 중심 기준 좌표 필터를 한 번 더 적용하고, 인근 그래프 노드별로 결과를 묶는다. 실패 시 DB 건물명 또는 기존 OSM 도로명으로 로컬 검색한다. |
| AI | `POST /api/mobility`가 서버에서 OpenAI Responses Structured Outputs로 조건을 추출한다. `mobility-chat.ts` 및 `mobility-panel.tsx`가 입력 누락 질문과 엔진 결과 설명을 담당한다. 이전 실제 호출 성공 기록은 5·7·8단계에 있으며 이번 분석에서는 외부 유료 API를 재호출하지 않았다. |
| 지도 데이터 | `GET /api/network`가 Supabase 공개 권한 키로 노드·엣지·건물·출처를 정렬·페이지 조회한다. 오류·빈 그래프일 때 Phase 1 GeoJSON을 사용한다. 이번에는 직접 PostgreSQL 읽기 전용 쿼리로 실제 Supabase 레코드를 별도로 확인했다. |
| 경로 계산 | 별도의 경로 탐색 HTTP API나 Server Action 없이 브라우저에서 `routing.ts`의 Dijkstra를 실행한다. 기존 OSM 경로만 사용하며 AI가 경로 형상을 생성하지 않는다. |
| 비교·시뮬레이션 | `travel-state.ts`가 일반·동행 프로필을 관리한다. `route-controls.tsx`에 추천·대안과 출처·검증 상태가 있다. `simulation.ts`는 복사본에 가상 경사로를 추가하고 전후 도달 범위를 비교한다. |

변환기는 `scripts/build_walk_network.py`다. OSM way의 순서 있는 노드 ID 쌍을 이용하고 좌표 근접이나 교차만으로 연결하지 않는다. 노드는 OSM ID와 좌표, 엣지는 way ID와 원본 순서 기준 세그먼트 인덱스, 양 끝 ID, WGS84 수평 길이 근삿값, 접근 태그와 출처를 보존한다. `routing.ts`는 방향·통행 제한을 적용하고 계단을 옵션에 따라 제외한다. 휠체어 모드에서 명시 불가 구간은 제외하며, 미확인은 후보로 허용할 수 있다. 이번 확장 감사의 **확인 전용 테스트**는 `wheelchair === true`만 따로 허용했다. 엔진은 끊긴 컴포넌트, 방향·통행·계단·경사·거리 제약 등 원인을 반환한다.

장소 선택은 현재 최대 100m 안의 조건상 후보 노드로 연결하며 출입구에서 그 노드까지의 실제 보행 관계를 검증하지 않는다. 따라서 이번 감사에서는 정확히 같은 OSM ID와 단순 최근접 후보를 구분했다. DB 구조와 변경 전략은 [DB 계획](database-migration-plan.md)에 정리했다.
