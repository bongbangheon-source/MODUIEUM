# 6단계 외부 보행 경로 검토

2026-11-30 KST 기준으로 공식 문서를 확인했다. 작업공간의 `.env*`와 프로세스 환경에는 이름이 `OPENROUTESERVICE_`, `ORS_`, `VALHALLA_`로 시작하는 설정이 없었다. 새 서비스의 계정과 키를 만들지 않았다.

## openrouteservice

- 현재 경로 후보 API는 `POST https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson`이다. 종전 호스트는 2026-11-24에 제거됐다. API 키를 `Authorization` 헤더에 넣고, WGS84 좌표를 경도·위도 순으로 보낸다. [호스트 이전 공지](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912/) · [종전 호스트 제거 공지](https://ask.openrouteservice.org/t/url-api-openrouteservice-org-removed/8189) · [GeoJSON 응답 문서](https://github.com/GIScience/openrouteservice/blob/main/docs/api-reference/endpoints/directions/requests-and-return-types.md)
- 공개 API는 구독별 요청량 제한과 Directions 입력 제한을 적용한다. 현재 계정에 적용되는 실제 일별·분당 할당량과 적용 조건은 HeiGIT 계정에서 확인해야 한다. 비인증 HEAD 도달 확인은 이 환경에서 연결 실패(`curl` 종료 7, HTTP `000`)로 끝났다. 인증 요청과 라이브 경로는 평가하지 않았다. [HeiGIT 요금제](https://account.heigit.org/info/plans) · [호스팅 API 제한](https://giscience.github.io/openrouteservice/hosted-api-restrictions)
- 서버 엔진은 GPLv3이다. 호스팅 응답은 HeiGIT의 2026년 안내에 따르면 CC BY-SA 4.0이 적용된다. 결과 사용과 출처 표기 조건은 HeiGIT 서비스 약관을 확인하고, OSM 데이터가 표시되면 OSM 출처 표기도 적용한다. [엔진 라이선스](https://github.com/GIScience/openrouteservice/blob/main/LICENSE) · [HeiGIT 답변](https://ask.openrouteservice.org/t/free-plan-in-an-app-with-a-paid-tier-license-cc-by-sa-4-0-personal-data-and-attribution-questions/8079) · [서비스 약관](https://account.heigit.org/info/tos) · [OSM 저작권](https://www.openstreetmap.org/copyright)

## Valhalla

- `/route`에서 위도·경도와 `costing: "pedestrian"`을 사용한다. FOSSGIS 데모는 공개 서비스이며 공정 이용 정책과 속도 제한이 적용된다. 운영 앱에서 사용할 경우 공식 안내에 따라 프로젝트에 알리고 앱을 식별하는 `X-Client-Id`를 전송한다. 비인증 `/status` 도달 확인은 이 환경에서 연결 실패(`curl` 종료 7, HTTP `000`)로 끝났다. 라이브 경로는 평가하지 않았다. [경로 API](https://valhalla.github.io/valhalla/api/turn-by-turn/api-reference/) · [공개 데모 안내](https://valhalla.github.io/valhalla/)
- 서버 엔진은 MIT 라이선스를 사용하며 OSM 데이터는 ODbL과 출처 표기 조건이 적용된다. [Valhalla 라이선스](https://valhalla.github.io/valhalla/) · [Valhalla 데이터 출처](https://valhalla.github.io/valhalla/mjolnir/data_sources/)

## 로컬 어댑터

`scripts/phase6_external.mjs`의 `externalWalkingCandidate(from, to, provider)`는 두 `[lon, lat]` 좌표와 교체 가능한 비동기 공급자를 사용한다. `createOpenRouteServiceProvider()`는 런타임의 `OPENROUTESERVICE_API_KEY` 또는 `ORS_API_KEY`를 사용한다. 키 부재, 잘못된 응답, HTTP 오류, 시간 초과에는 후보를 반환하지 않는다. 정상 응답은 공급자 좌표와 거리·시간을 사용하며 `tier: 3`, `verification: "unverified"`, `wheelchairAccess: "unknown"`이 지정된다.

`createFixtureWalkingProvider()`는 공급자 ID를 `fixture`로 기록한다. 오프라인 테스트에서 요청·응답 처리만 확인하며 실서비스 경로 제공률에는 집계하지 않는다. 외부 경로는 로컬 그래프에 추가되지 않으며 경로 단절 구간에 임의의 직선을 생성하지 않는다. 6단계 실험에서 외부 후보 제공률은 라이브 측정 자료가 없어 산출할 수 없다.

```powershell
node --test tests/phase6-external.test.mjs
```
