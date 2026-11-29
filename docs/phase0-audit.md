# 모두이음 Phase 0 개발 환경 감사

점검일 2026-11-29 (KST). 범위는 작업공간 `C:\모두이음` 전체다.

## 프로젝트 구조와 구현 상태

```text
C:\모두이음
├── .env
├── JSON_Data.geojson
├── KML_data.kml
├── 원본_OSM_데이터.json
└── docs/
    └── phase0-audit.md
```

`docs/`는 이번 점검에서 추가했다. 점검 전에는 하위 디렉터리가 없었다. `git status --short`는 Git 저장소를 찾지 못했다.

- `package.json`, 패키지 잠금 파일, `node_modules`가 없다. Next.js, React 및 주요 라이브러리 버전과 설치 상태를 확인할 수 없다.
- `tsconfig.json`, Next.js 설정, `app/`, `pages/`, `src/` 및 앱 소스가 없다. 지도 UI, 길찾기, 접근성 개선 시뮬레이션, API 라우트, 데이터베이스 스키마의 구현은 이 작업공간에서 확인되지 않았다.
- 유지 대상은 원본 OSM, 두 변환본의 OSM 식별자와 지형 속성, 기존 환경 설정이다. 수정할 앱 소스는 확인되지 않았다. 기존 소스가 별도로 있다면 먼저 저장소를 확보하고 그 의존성과 구현을 기준으로 재점검한다.

## 환경변수와 API 준비 상태

`.env` 한 개에서 아래 9개 항목이 비어 있지 않음을 확인했다. `.env.local`은 없다. 값은 출력하거나 문서에 기록하지 않았다. 파일 내 설정 여부까지만 확인했으며 앱의 환경변수 로딩과 인증은 미검증이다.

| 서비스 | 설정된 환경변수 | 연동 준비 상태 |
| --- | --- | --- |
| Kakao Maps | `NEXT_PUBLIC_KAKAO_JS_KEY`, `KAKAO_REST_API_KEY` | JS SDK 로더와 지도 초기화 코드가 없다. 웹 도메인 등록, 키 유효성 및 지도 렌더링은 미검증이다. REST 키는 필요한 서버 호출에 사용한다. [Kakao Maps Web 가이드](https://apis.map.kakao.com/web/guide) |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` | 서버 클라이언트와 요청 경로가 없다. 키 유효성, 모델 접근 권한, 응답은 미검증이다. [OpenAI Quickstart](https://developers.openai.com/api/docs/quickstart) |
| Supabase | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL` | 클라이언트 초기화와 스키마·마이그레이션이 없다. 프로젝트 접근, RLS 정책 및 JWT 검증은 미확인이다. 시크릿 키는 서버 전용으로 유지한다. [Supabase API 키 가이드](https://supabase.com/docs/guides/api/api-keys) |
| OpenRouter | `OPENROUTER_API_KEY` | 환경변수 존재만 확인했다. |

Kakao Maps, OpenAI, Supabase에 실제 요청을 보내지 않았다. 세 서비스의 연결 상태는 모두 미검증이다.

## OSM 데이터 구조

| 실제 경로 | 크기 | 형식과 구조 |
| --- | ---: | --- |
| `C:\모두이음\JSON_Data.geojson` | 1,297,794 B | Overpass Turbo의 GeoJSON `FeatureCollection`. 피처 1,939개 중 `LineString` 1,916개, `Polygon` 23개. `properties.@id`에 OSM way 식별자와 원본 태그가 있다. 좌표 순서는 경도, 위도다. |
| `C:\모두이음\KML_data.kml` | 720,490 B | KML 2.2 XML. `Document` 1개와 `Placemark` 1,939개. `LineString` 1,916개, `Polygon` 23개. `ExtendedData`에 `@id` 및 태그가 있다. |
| `C:\모두이음\원본_OSM_데이터.json` | 1,688,413 B | Overpass API 출력. OSM 데이터 버전 0.6. 최상위 `version`, `generator`, `osm3s`, `elements`를 포함한다. `elements`는 전부 `way` 1,939개다. 각 way에서 `id`, `nodes`, `geometry`, `bounds`, `tags` 필드를 확인했다. |

- 세 파일 모두 파싱에 성공했다. 각 파일의 way ID 집합이 일치한다. GeoJSON과 Overpass 원본의 데이터 기준 시각은 2026-11-28 09:23:39 UTC다.
- 원본의 좌표 범위는 경도 126.925582~126.9492421, 위도 37.5597872~37.5777767이다. 총 좌표 10,420개와 고유 노드 참조 8,039개가 있다. 모든 way에서 `nodes`와 `geometry`의 길이가 일치하며, 동일 노드 ID에서 좌표 충돌이 발견되지 않았다. 독립 `node`나 `relation` 객체는 없다.
- `highway` 태그는 1,938개에 있다. 주요 값은 `footway` 944개, `service` 363개, `path` 303개, `steps` 287개다. 접근성 태그는 `surface` 39개, `incline` 11개, `handrail` 7개, `wheelchair` 1개다. `ramp`, `kerb`, `smoothness`, `width`, `step_count`의 정확한 키는 발견되지 않았다.

## 실행 검증에서 발견된 오류

| 검증 | 결과 |
| --- | --- |
| `node --version` / `npm.cmd --version` | Node.js v26.7.0 / npm 11.19.0 |
| `npm.cmd run build` | `ENOENT` (코드 -4058). 루트 `package.json`이 없어 컴파일이 시작되지 않았다. |
| `npm.cmd run typecheck` | 동일한 `ENOENT` (코드 -4058). 프로젝트의 타입 검사에 진입하지 못했고 PATH에서도 `tsc`를 찾지 못했다. |

npm 캐시의 로그 디렉터리에 쓰기 권한이 없다는 부가 메시지가 있었다. 두 검증을 중단시킨 원인은 `package.json` 부재다. 현재 폴더만으로 웹앱을 실행할 수 없다.

## 다음 단계 권장 사항

1. 기존 앱 저장소가 있다면 해당 루트와 잠금 파일을 확보한다. 새 앱으로 시작하기로 결정하면 Next.js, React, React DOM과 개발 의존성 `typescript`, `@types/node`, `@types/react`, `@types/react-dom`을 구성한다. 선택 버전과 Node.js 지원 범위를 맞춘 뒤 프로덕션 빌드와 별도 `tsc --noEmit` 검증을 실행한다. [Next.js 설치 가이드](https://nextjs.org/docs/app/getting-started/installation)
2. 서버의 OpenAI 호출에는 `openai`, Supabase 연동에는 `@supabase/supabase-js`를 후보로 둔다. Kakao Maps는 공식 브라우저 SDK를 사용하면 npm 래퍼가 필요 없다. 앱을 구성한 뒤 등록 도메인에서 지도 렌더링, 서버의 OpenAI 최소 요청, Supabase의 제한된 읽기 요청을 각각 확인한다. [OpenAI Quickstart](https://developers.openai.com/api/docs/quickstart) · [Supabase JS 설치](https://supabase.com/docs/reference/javascript/installing) · [Kakao Maps Web 가이드](https://apis.map.kakao.com/web/guide)
3. OSM 원본의 노드 ID로 보행 그래프를 구성하고 GeoJSON을 지도 표시용으로 검토한다. 지도 표시에 타입 선언이 필요하면 `@types/geojson`을 고려한다. 현재 KML은 별도 파서 의존성 없이 교차 확인 자료로 보존할 수 있다.
4. 그래프를 만들 때 계단, 보행 접근 제한, 면 형상, 교량과 터널을 검토한다. 접근성 태그 누락은 미상으로 기록하고, 경사·턱·폭을 실제 캠퍼스 기준으로 검증한 후 이동 프로필별 통행 조건과 개선 시뮬레이션 기준을 정의한다.

