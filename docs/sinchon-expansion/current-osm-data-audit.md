# 현재 OSM 데이터 감사

## 원본과 변환본

| 프로젝트 루트 파일 | 형식과 구조 | 크기 |
| --- | --- | ---: |
| `원본_OSM_데이터.json` | Overpass JSON 0.6. `elements`에 way만 있고 각 way에 `nodes`, `geometry`, `tags`, `bounds`가 있다. 독립 node·relation 객체는 없다. | 1,688,413 B |
| `JSON_Data.geojson` | FeatureCollection, LineString 1,916개 및 Polygon 23개 | 1,297,794 B |
| `KML_data.kml` | KML 2.2, Placemark 1,939개와 ExtendedData. 선 1,916개 및 면 23개 | 720,490 B |

원본의 OSM 기준 시점은 **2026-11-28 09:23:39 UTC**, 생성기는 Overpass API 0.7.62.4다. 범위는 경도 **126.925582~126.9492421**, 위도 **37.5597872~37.5777767**다. 세 파일은 같은 way ID 1,939개를 담는다. 7자리로 반올림한 좌표의 비방향 선분 다중집합 비교에서 GeoJSON·KML 모두 불일치 0건이었다. 세 파일을 합산하지 않았다.

| 집계 | 결과 |
| --- | ---: |
| 원본 way | 1,939 |
| 원본 고유 노드 ID | 8,039 |
| 원본 연속 노드 쌍 | 8,481 |
| 출력 제외 | 보행자 면 23개와 highway 없는 way 1개. 제외 way에만 있는 노드 192개 |
| 출력 way / 노드 / 엣지 | 1,915 / 7,847 / 8,247 |
| 중복 평행 엣지 | 동일 무방향 노드 쌍 1개, 추가 엣지 1개. 각각 원본 way ID 보존 |

| highway | way 수 | 생성 엣지 수 |
| --- | ---: | ---: |
| footway | 944 | 2,560 |
| path | 303 | 3,471 |
| steps | 287 | 540 |
| pedestrian | 30 | 39 |
| service | 363 | 1,591 |
| living_street | 8 | 37 |
| residential | 3 | 9 |
| 미기록 | 1 | 0 |

| 원본 태그 | way 집계 |
| --- | --- |
| foot | yes 7, permissive 2 |
| access | private 4, no 5, yes 1, permissive 1 |
| oneway / oneway:foot | yes 49·no 9 / 0 |
| wheelchair | yes 1 |
| incline | 11개. 수치 5개(10% 2, 15% 1, 20% 1, 30% 1), 방향 6개(up 5, down 1) |
| width / smoothness | 각각 0 |
| surface | 39개. asphalt 12, ground 10, paving_stones 8, gravel 3, paved 2, woodchips 2, cobblestone 1, unpaved 1 |
| bridge / tunnel / layer | 46 / 43 / 82 |
| crossing | 150개. marked 5, uncontrolled 126, traffic_signals 3, unmarked 16 |

## 그래프 연결성 대조

| 지표 | 원본 재생성 | 원격 Supabase |
| --- | ---: | ---: |
| 노드 / 엣지 | 7,847 / 8,247 | 7,847 / 8,247 |
| 무방향 연결 요소 / 최대 요소 노드 | 161 / 6,752 | 161 / 6,752 |
| 최대 요소 밖 노드 / way / 엣지 | 1,095 / 271 / 942 | 1,095 / 271 / 942 |
| 고립 노드 / 고아 엣지 | 0 / 0 | 0 / 0 |
| 계단 / 휠체어 미확인 / 수치 경사 미확인 엣지 | 540 / 8,246 / 8,219 | 540 / 8,246 / 8,219 |

연결 요소는 통행 정책을 적용하기 전 구조적 무방향 수치다. '연결되지 않은 보행로'는 이 표에서 최대 요소 밖에 엣지가 있는 고유 way로 정의했다. 원격과 로컬의 노드 ID·좌표·요소 ID, 엣지 ID·양 끝·거리·유형·접근 상태·휠체어·요소 ID·검증 상태와 원본 태그 불일치는 0건이다. 별도 임시 출력 위치에서 재생성한 4개 자료는 기존 출력과 바이트 단위로 일치했다. [원본 변환 검증 보고서](../../data/phase1/data_validation_report.md) · [OSM 출처](https://www.openstreetmap.org/copyright)
