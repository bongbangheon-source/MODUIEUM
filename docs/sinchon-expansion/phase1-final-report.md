# 신촌 생활권 확장 1단계 최종 보고

**판정: FAIL.** 기존 그래프로는 신촌 생활권의 필수 5개 경로를 계산할 수 없다. 원본과 원격 Supabase가 일치했고, 같은 캠퍼스 대조 경로는 두 그래프 모두 정상 계산됐다. 실패 지점은 원격 DB나 최단경로 계산 단계가 아니라, 주요 거점이 그래프에 매핑되지 않는 끝점 검증 단계다.

| 검수 항목 | 결론 |
| --- | --- |
| 유지 가능한 기능 | 기존 Next.js·Kakao UI, 이름·주소 검색, AI 조건 추출, Dijkstra, 경로 비교·근거, 가상 시뮬레이션, 읽기 API·RLS 설계 |
| 현재 데이터 범위 | OSM 위도 37.5597872~37.5777767, 경도 126.925582~126.9492421. 노드 7,847, 엣지 8,247 |
| 5개 거점 | 연세대 정문만 동일 OSM 노드로 연결. 신촌역 2호선·이대역 2호선·스타광장 기준점에는 100m 이내 후보 없음. 서강대는 정문 좌표 미확인, 확인한 인근 접근점에도 후보 없음 |
| A–E 경로 | 일반 0/5, 계단 회피 0/5, 휠체어 확인 전용 0/5. 각 그래프에서 15회, 전체 30회 실행 |
| 일반·계단 회피 구현 가능성 | 기존 엔진 재사용 가능. 남쪽 회랑과 정확한 진입점 수집 및 방향·접근 제한 회귀가 우선 |
| 휠체어 정보 | 현 엣지 8,246개 미확인, 원본 yes 1개. 확인 경로를 찾지 못하면 명시하고 후보와 구분 |
| 추가 OSM 수집 | 필요. 서비스 경계와 우회 여유를 포함한 쿼리 준비 |
| Supabase | 기존 자료 보존. 데이터셋 버전, 스테이징, 전환·되돌리기 설계 필요 |
| 카카오 검색 | 새 범위와 초기 bounds, 노선·출입구 선택, 그래프 범위 확인이 필요 |
| 다음 수정 후보 | `scripts/build_walk_network.py`, `scripts/import_supabase_map.py`, 별도 승인 마이그레이션, `app/api/network/route.ts`, `app/api/places/route.ts`, `app/network.ts`, `app/places.ts`, `app/campus-map.tsx` |
| 기술 문제 | 교차하지만 공유 ID가 없는 입체교차, OSM 태그 누락, 세그먼트 인덱스 변경, 지도 렌더링 및 모바일 전송량 |
| 권장 순서 | 정문·출구 및 경계 승인 → 추가 수집 → 별도 버전 변환 → A–E 및 기존 교내 회귀 → DB 스테이징·검색/지도 범위 검증 → 승인 후 전환 |

## 산출물

- [현재 프로젝트와 연동 조사](current-project-audit.md)
- [현재 OSM 데이터와 원격 그래프 대조](current-osm-data-audit.md)
- [거점 좌표와 연결 요소](landmark-connectivity.md)
- [경로 테스트 결과](route-test-results.md)
- [연결 누락 및 오류 분류](missing-network-analysis.md)
- [수집 범위와 재현 절차](osm-expansion-plan.md) · [Overpass QL](sinchon-pedestrian.overpassql)
- [Supabase 버전 관리·마이그레이션 계획](database-migration-plan.md)
- [검색 및 지도 확장 계획](search-and-map-expansion.md)
- [지도에서 열 수 있는 진단 GeoJSON](coverage-diagnostics.geojson)

읽기 전용 Supabase 조회, 공개 위치 자료 대조, 기존 데이터 재생성 검증 및 문서만 수행했다. 운영 DB, 앱 코드와 디자인, 환경변수, 기존 데이터는 변경하지 않았다. 확장 쿼리 실행 및 배포는 수행하지 않았다. 현장 이동 안전성이나 가상 시설의 설치 가능성은 검증 범위에 포함하지 않았다.
