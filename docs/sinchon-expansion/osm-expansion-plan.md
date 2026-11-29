# 신촌 생활권 추가 OSM 수집 계획

## 경계 초안

다음 범위는 행정동 경계가 아닌 **거점 중심 서비스 초안**이다. 기존 교내 북측 범위를 고려하고, 남쪽의 서강대 주변 접근점을 수용하며, 동쪽 이대역까지 포함한다. 공식 캠퍼스 문과 역의 실제 보행 진입점이 검증되면 세부 경계를 승인한다.

| 범위 | 남, 서, 북, 동 | 근거 |
| --- | --- | --- |
| 서비스 경계 제안 | `37.5495,126.9310,37.5778,126.9500` | 5개 거점의 확인 좌표 또는 진단용 접근점과 기존 캠퍼스 북측을 포함 |
| 수집 범위 제안 | `37.5465,126.9225,37.5805,126.9540` | 서비스 경계 밖으로 남·북 약 300m, 동 약 350m 여유. 서쪽은 기존 원본의 최서단까지 보존하도록 더 넓힘 |
| 현재 원본 | `37.5597872,126.925582,37.5777767,126.9492421` | 실제 좌표 최소·최대. 남쪽 역 출구 및 서강대 접근점 미포함 |

보행 우회 연결을 검증한 후 부족한 쪽에서만 수집 범위를 늘린다. 서비스 바깥 데이터를 화면에 모두 노출할 필요는 없으며 경로 그래프에는 유지할 수 있다. 경계 단면 경로를 검사하고, 특히 연세로 남북축, 신촌오거리, 신촌로 및 서강대 앞 백범로의 실제 횡단 연결을 우선 확인한다.

## 실행 가능한 수집 쿼리

[Overpass QL 파일](sinchon-pedestrian.overpassql)을 Overpass Turbo에 붙여 넣고 JSON을 **새 버전 폴더에** 내보낸다. 명령행에서는 검토·승인 후 아래와 같이 실행할 수 있다. 이번 분석에서는 이 확장 쿼리를 실행하지 않았다.

```powershell
curl.exe --fail --show-error --max-time 120 --retry 2 --retry-delay 10 --data-urlencode "data@docs/sinchon-expansion/sinchon-pedestrian.overpassql" "https://overpass-api.de/api/interpreter" --output "$env:TEMP/moduieum-sinchon-candidate.json"
```

응답의 JSON 파싱과 `remark`, 요소 수, 메타데이터를 확인한다. 429·5xx·타임아웃이면 서버 지침 및 백오프(예: 10초, 30초)를 따른다. 재차 실패하면 겹침을 둔 소구역으로 나눠 요청하고 동일 버전 요소를 중복 제거한다. 전송 오류나 부분 응답을 운영 입력으로 사용하지 않는다. [Overpass QL 문서](https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL)

## 데이터 재사용과 검증

- 원본 way 순서와 OSM ID를 유지하고 `type/id/version`으로 겹치는 자료를 대조한다. 같은 ID·같은 버전은 한 번만 수용한다. 새 버전은 좌표·순서·태그 차이를 기록하며, 기존 버전과 출처 해시를 보존한다. 최신 스냅샷에 없는 기존 객체는 삭제·분할 여부를 별도 확인한다.
- `highway`, `foot`, `access`, 조건부 접근, `oneway:foot`, `sidewalk`, `crossing`, `entrance`, `railway=subway_entrance`, `barrier`, `wheelchair`, `incline`, `width`, `surface`, `smoothness`, `kerb`, `step_count`, `ramp`, `bridge`, `tunnel`, `layer`, `level`을 검증한다. 속성 미기록은 unknown으로 유지한다. 넓힌 도로 유형, 보행자 면, 엘리베이터, 장벽, 회전 제한 relation은 검토 대상으로 수집하고 현 변환기에 바로 투입하지 않는다.
- 현 변환기는 way만 요구한다. 다음 단계에서 node·relation을 검증용으로 분리하거나 수집 포맷 변환기를 추가한다. 별도 노드 객체의 횡단·단차·출입 속성과 way 속성을 구별한다. 연결은 공유 OSM 노드나 명시적 근거로만 적용한다. 서로 다른 높이의 좌표 교차는 연결 근거가 아니다.
- 테스트는 원본 범위 회귀, 중복·고아·컴포넌트, 경계 우회, 입체교차, A–E 3개 프로필, 출구 매핑의 불확실성을 포함한다. 현장 조사 없이 이동 안전이나 경사로 설치 가능성을 확정하지 않는다.
- 파생 데이터에 © OpenStreetMap contributors, ODbL 1.0, 기준 시각, 출처 해시를 포함하고 공개 사용 시 적용되는 파생 DB 또는 변경분 제공 의무를 확인한다. [OSM 저작권](https://www.openstreetmap.org/copyright) · [OSMF 출처 가이드](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)
