# 모두이음 ModuIeum

연세대학교 신촌캠퍼스 보행 네트워크를 탐색하고 접근성 개선 시나리오를 비교하는 웹앱입니다. 기본 길찾기에 회원가입이 필요 없습니다. 지도에서 출발지와 목적지를 고르고, 이동 조건을 직접 설정하거나 AI 채팅에 입력하세요.

## 로컬 실행

Node.js 26.x와 npm으로 검증했습니다. Python 3는 그래프 재생성과 DB 가져오기에만 필요합니다. 운영 빌드는 로컬과 같은 Node.js 주 버전으로 설정할 수 있습니다. [Vercel Node.js 버전](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)

```sh
npm ci
npm run dev
```

카카오 개발자 콘솔에 등록한 `http://localhost:3000`으로 접속합니다. 프로덕션 모드 확인은 `npm run build` 후 `npm start`를 실행합니다.

```sh
npm run typecheck
npm run lint
npm test
npm run build
python scripts/build_walk_network.py
python scripts/import_supabase_map.py --dry-run
```

## 환경변수

로컬에서 `.env.local` 또는 `.env`에 설정합니다. 환경변수 파일은 Git에서 제외됩니다.

| 이름 | 용도 |
| --- | --- |
| `NEXT_PUBLIC_KAKAO_JS_KEY` | 허용된 도메인에서 브라우저 카카오 지도 로드. 공개 JavaScript 키 |
| `SUPABASE_URL` | 서버에서 읽는 Supabase 프로젝트 HTTPS URL |
| `SUPABASE_PUBLISHABLE_KEY` | 서버의 Data API 읽기에 사용하는 공개 권한 키 |
| `OPENAI_API_KEY` | 서버의 이동 조건 추출용 비밀키 |
| `OPENAI_MODEL` | Responses API Structured Outputs를 지원하고 프로젝트에서 사용 가능한 모델 |
| `SUPABASE_DB_URL` | DB 관리 환경에서만 사용하는 PostgreSQL 접속 URI |
| `SUPABASE_SECRET_KEY` | 별도 관리 작업용 비밀키. 웹앱과 가져오기 스크립트에는 불필요 |

`KAKAO_REST_API_KEY`는 서버의 장소·주소 검색에 사용합니다. 키가 없거나 조회에 실패하면 지도 데이터에 기록된 이름으로 검색할 수 있습니다. `SUPABASE_JWKS_URL`, `OPENROUTER_API_KEY`는 현재 웹앱에서 사용하지 않습니다. 비밀키를 `NEXT_PUBLIC_` 변수에 넣지 마세요.

## DB 마이그레이션과 가져오기

1. Supabase Connect에서 직접 또는 세션 풀러 접속 URI를 확보합니다. `psql`이 설치된 관리자 환경의 프로세스에 `SUPABASE_DB_URL`을 주입합니다.
2. `python scripts/import_supabase_map.py --inspect`로 기존 테이블·추정 행 수와 `moduieum_` 이름 충돌을 읽기 전용으로 확인합니다. 기존 지도 데이터가 있다면 정확한 행 수, 스키마와 백업을 확인하고 적용 여부를 판단합니다.
3. 승인 후 [SQL 마이그레이션](supabase/migrations/20261129120000_moduieum_map.sql)을 기존 마이그레이션 절차에 따라 적용합니다. 출처·검증 상태·건물·노드·엣지·접근성 시설에 RLS를 설정합니다. 익명·인증 클라이언트는 조회 권한을 갖습니다.
4. `python scripts/import_supabase_map.py --import`를 실행합니다. 빈 DB에는 출처 1개, 노드 7,847개, 엣지 8,247개가 들어가며 동일 입력 재실행 시 추가 행은 0개여야 합니다. 기존 검증 정보는 유지됩니다.
5. 공개 키 조회, 인증 역할 조회와 쓰기 거부를 원격에서 확인합니다. 원격 DB에 Phase 1 보행 데이터를 입력했고, 앱의 `/api/network`에서 `mode: "supabase"`를 확인했습니다. Supabase 조회 실패 시 로컬 스냅샷으로 길찾기를 사용할 수 있습니다.

[DB 적용 기록과 검증 절차](docs/phase2-supabase.md)

## 데이터 출처와 기능 범위

OpenStreetMap Overpass 스냅샷(2026-11-28 UTC)을 원본으로 사용합니다. GeoJSON과 KML은 대조 자료입니다. [검증 보고서와 ODbL 안내](data/phase1/data_validation_report.md)

공개 지도에는 **© OpenStreetMap contributors**와 저작권 페이지 링크를 표시합니다. 파생 그래프 데이터는 ODbL 1.0으로 제공하고 라이선스와 출처 고지를 함께 유지합니다. 공개 배포 시 기계 판독 가능한 파생 데이터 또는 변경분을 내려받을 수 있는 공개 링크를 제공하세요. 카카오 지도 바탕의 공급자 표기도 유지합니다. [OpenStreetMap 저작권](https://www.openstreetmap.org/copyright) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) · [OSMF 출처 표기 가이드라인](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)

- 경로는 기존 OSM 보행망을 사용합니다. 실외 접속은 35m 이내의 노드와 기존 간선 위 계산점을 검토합니다. 지도에 표시한 장소 대표 좌표와 실제 출입구 사이의 연결 근거가 없으면 미확인으로 표시합니다.
- 최단·대안 경로, 일반·동행 조건, 계단 회피, 경사와 거리 제한을 지원합니다. 접근성 미확인 값은 후보로 표시합니다. 현장 검증이 없는 경로의 통행 안전성은 확인되지 않았습니다. 시간은 가정 속도에 따른 추정치입니다.
- 채팅은 분석에 필요한 현재 메시지와 이전 구조화 조건을 전송하며, 앱 DB에 대화를 저장하지 않습니다. 화면에서 대화를 지울 수 있습니다.

## Vercel 배포 준비와 확인 절차

실제 배포는 승인 후 수행합니다. 운영 DB나 프로젝트 설정의 변경은 기존 상태를 확인한 뒤 진행합니다.

1. Vercel 프로젝트에서 이 폴더를 루트로 선택하고 Next.js 프리셋 및 Node.js 26.x를 선택합니다. 설치에 `npm ci`, 빌드에 `npm run build`를 사용합니다. 정적 내보내기는 서버 API에 적합하지 않습니다. `data/phase1/walk_network.geojson`과 `next.config.ts`의 파일 추적 설정을 배포 소스에 포함합니다.
2. **Settings → Environment Variables**에서 `NEXT_PUBLIC_KAKAO_JS_KEY`, `KAKAO_REST_API_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `OPENAI_API_KEY`, `OPENAI_MODEL`을 Preview와 Production에 필요한 범위로 설정합니다. 환경별 자격 증명을 분리하고, 변경 후 해당 환경을 새로 배포합니다. 관리자용 `SUPABASE_DB_URL`과 `SUPABASE_SECRET_KEY`는 웹 런타임에 설정할 필요가 없습니다. [Vercel 환경변수](https://vercel.com/docs/environment-variables/managing-environment-variables)
3. Kakao Developers의 **앱 → 앱 설정 → 플랫폼 키 → JavaScript Key → JavaScript SDK 도메인**에 실제 HTTPS 운영 도메인과 사용할 고정 Preview 도메인을 각각 등록합니다. 개발 요청은 등록된 `http://localhost:3000`으로 확인합니다. [카카오 지도 JavaScript SDK 가이드](https://apis.map.kakao.com/web/guide)
4. 공개 전 지도 앱의 쿼터와 소진 알림을 확인합니다. `/api/mobility`는 회원가입 없이 동작하므로 공개 운영에서는 경로 단위 요청 속도 제한과 지출 알림을 설정합니다. AI 입력·출력 제한과 HTTP 429 처리는 있으나, 앱 내부의 누적 요금 상한은 없습니다. OpenAI 프로젝트 Limits에서 별도로 하드 한도를 활성화할 수 있습니다. 집행 지연으로 한도를 소폭 넘길 수 있으므로 요청 속도 제한도 적용하세요. [카카오 쿼터](https://developers.kakao.com/docs/ko/getting-started/quota) · [OpenAI API 가격](https://openai.com/api/pricing/) · [OpenAI 프로젝트 관리](https://help.openai.com/en/articles/9186755-managing-your-work-in-the-api-platform-with-projects)
5. **배포 후 스모크 테스트**에서 실제 배포 URL의 홈페이지, 카카오 타일·계단, OSM 출처 표기, `/api/network`의 `mode`와 수량, AI 조건 추출과 경로 재계산, 모바일 탭과 휠체어 후보 비교를 확인합니다. Supabase를 적용한 환경에서는 반드시 `mode: "supabase"`와 읽기 권한을 확인합니다. 함수 로그에서 설정 오류·429를 확인하되 비밀값이나 요청 원문을 기록하지 않습니다. 배포 실패 시 직전 배포로 되돌리고 DB는 별도 변경으로 관리합니다.

[최종 개발 보고서](docs/final-development-report.md) · [배포 안내](docs/deployment-guide.md)

## 신촌 6단계 로컬 경로 실험

프로젝트 루트에서 Python 진입점을 실행하면 기존 TypeScript 경로 엔진으로 5.5단계 후보를 평가합니다. 신규 패키지나 API 키는 필요 없습니다. 산출물은 `data/phase1/sinchon-expansion/phase6/`에 저장되며 입력 데이터와 운영 그래프는 그대로 사용합니다. 같은 시드의 표본·경로는 재현되며 실행 시간과 메모리는 환경에 따라 달라집니다.

```powershell
python -B -m scripts.optimize_sinchon_routing
node scripts/phase6_route_cli.mjs '연세대 정문' '신촌역 3번 출구' wheelchair
```

CLI는 알려진 장소 이름과 정확한 OSM 노드 ID를 지원합니다. 모드는 `walk`, `no_steps`, `wheelchair`, `verified`입니다. 외부 보행 후보를 요청할 때만 CLI 끝에 `--external`을 추가합니다. 로컬 프로세스의 `OPENROUTESERVICE_API_KEY` 또는 `ORS_API_KEY`가 필요합니다. 외부 후보의 휠체어 접근성은 미확인으로 표시됩니다.

[6단계 보고서](docs/sinchon-expansion/phase6-routing-optimization-report.md) · [재현 설정](scripts/phase6_config.json)

## 신촌 7단계 외부 보행 후보

서버 전용 옵션은 `.env.example`에 있습니다. ORS Directions 키가 있으면 기존 로컬 환경에 `OPENROUTESERVICE_API_KEY`를 설정합니다. 사용하는 Valhalla 서버가 있다면 `VALHALLA_BASE_URL`에 권한 있는 HTTPS 주소를, 공개 데모라면 이용 정책에 맞는 `VALHALLA_CLIENT_ID`도 설정합니다. 외부 후보는 UI의 **신촌 보행 후보 조회** 버튼을 눌렀을 때 요청됩니다. 출입구가 미확인이면 공급자 스냅점까지의 후보로 표시합니다.

```powershell
node scripts/benchmark_sinchon_phase7.mjs
node scripts/probe_sinchon_phase7.mjs --configured
```

첫 번째 명령은 저장된 실응답을 재평가합니다. 두 번째는 설정된 공급자에 실제 요청하므로 해당 계정의 사용 한도를 적용받습니다. 공식 데모 검수는 정책 확인 후 `--fossgis-demo`를 명시합니다. [7단계 검증 보고서](docs/sinchon-expansion/phase7-multi-engine-routing-report.md)
