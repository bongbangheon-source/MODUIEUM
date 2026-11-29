# 모두이음 배포 안내

이 문서는 배포 준비와 승인 후 확인 순서다. Phase 17에서는 실제 배포, 운영 DB 변경 및 유료 API 검증을 수행하지 않았다.

## 실행과 빌드

```powershell
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
npm run start
```

Next.js 16의 패키지 엔진 조건은 Node.js 20.9 이상이다. 개발 주소는 등록된 `http://localhost:3000`을 사용한다. `dev`와 `start`는 같은 포트를 사용할 수 있으므로 동시에 실행할 때는 포트를 구분한다.

## 환경변수

로컬은 `.env.local`을 사용하고, 배포 환경은 프로젝트 설정에서 Preview와 Production을 구분한다. 관리자용 DB 접속 URI나 서비스 역할 키는 웹 런타임에 넣지 않는다. [Vercel 환경변수](https://vercel.com/docs/environment-variables)

| 변수 | 적용 범위 |
| --- | --- |
| `NEXT_PUBLIC_KAKAO_JS_KEY` | 브라우저에 공개되는 지도 JavaScript 키. 없으면 로컬 대체 지도 |
| `KAKAO_REST_API_KEY` | 서버 장소·주소 검색. 없거나 조회 실패 시 저장된 장소 검색 |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | 서버의 자연어 조건 추출. 없으면 직접 길찾기와 규칙 기반 채팅 사용 |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | 선택 사항. 서버에서 공개 읽기 데이터 사용. 없거나 조회 실패 시 로컬 스냅샷 |
| `OPENROUTESERVICE_API_KEY` 또는 `ORS_API_KEY` | 선택 사항. 서버 외부 보행 후보 |
| `VALHALLA_BASE_URL`, `VALHALLA_CLIENT_ID` | 선택 사항. 사용할 권한이 있는 Valhalla 구성 |
| `DATA_GO_KR_SERVICE_KEY`, `ACCESSIBILITY_CLOUD_APP_TOKEN` | 선택 사항. 지원되는 서버 측 공공데이터 및 시설 정보 |
 
`MODUIEUM_ROUTE_REPLAY_AT`은 고정 시각 검증용이다. 운영 환경에는 설정하지 않는다.

## 승인 후 Vercel 절차

1. 배포할 Git 저장소에 앱, 잠금 파일, 필수 정적 자료가 포함됐는지 확인한다. 현재 점검 폴더는 Git 작업 트리로 인식되지 않아, 실제 저장소에서 `.env` 계열의 추적 상태를 확인해야 한다. `.env.example`만 공유한다.
2. Vercel 프로젝트에서 저장소를 가져오고 이 앱을 루트로 선택한다. Next.js 프리셋, 프로젝트 엔진 요구사항을 충족하는 지원 Node 버전, 잠금 파일 기준 설치와 `npm run build`를 사용한다. 정적 내보내기 대신 서버 API가 실행되는 기본 Next.js 설정을 사용한다. [Vercel Git 배포](https://vercel.com/docs/git)
3. 정적 OSM 그래프, 출처 자료, 저장 공급자 경로를 포함한다. `next.config.ts`의 파일 추적 규칙을 유지한다. 카카오 개발자 콘솔에서 JavaScript 키에 실제 서비스 주소와 검증에 사용할 고정 Preview 주소를 등록한다. [Kakao 지도 Web SDK](https://apis.map.kakao.com/web/guide/)
4. 필요한 키를 등록한 뒤 승인된 환경만 배포한다. 설정값을 변경하면 해당 환경을 새로 빌드·배포한다. 공개 전에 외부 서비스 쿼터 및 비용 제한을 확인한다. AI API에는 인스턴스별 처리량 제한이 있으며, 여러 인스턴스 전체의 비용 한도는 공급자 설정에서 관리한다. [Vercel 환경변수 적용 범위](https://vercel.com/docs/environment-variables)
5. 실제 배포 URL에서 Kakao 타일·장소 검색·다중 경로·모바일 화면·자연어 조건 추출을 확인한다. Supabase를 선택했다면 웹앱의 읽기 권한과 RLS를 해당 환경에서 확인한다. 비밀값과 위치·대화 원문은 진단 로그에 기록하지 않는다. 기존 RLS와 DB 변경 절차는 [DB 적용 기록](phase2-supabase.md)에 있다.

운영 주소와 설정은 아직 검증하지 않았다. 공개 데이터에 기반한 후보는 현장 휠체어 통행을 보장하지 않으며 시설 내부 접속이 확인되지 않은 경우가 있다. 지도와 배포 자료의 OSM 출처 고지를 유지한다. [OpenStreetMap 저작권](https://www.openstreetmap.org/copyright)