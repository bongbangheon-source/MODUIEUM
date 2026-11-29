# 모두이음 2단계 Supabase 구축 기록

## 원격 적용 기록 (2026-11-29 KST)

기존 앱 테이블과 `moduieum_` 이름 충돌이 각각 0개임을 읽기 전용으로 확인했다. 이후 SQL 마이그레이션과 가져오기를 단일 PostgreSQL 트랜잭션에서 적용했다. 첫 실행은 출처 1개, 노드 7,847개, 엣지 8,247개를 추가했고 재실행 추가분은 각각 0개였다. 계단 540개, 휠체어 미확인 8,246개, 경사 미확인 8,219개를 확인했다. `anon`과 `authenticated`의 읽기와 쓰기 권한 부재를 확인했다. 로컬 프로덕션 앱의 `/api/network`는 HTTP 200과 `mode: "supabase"`를 반환했다.

이 적용은 SQL 직접 실행으로 수행했으며 Supabase CLI 마이그레이션 이력은 별도로 등록하지 않았다. 향후 CLI로 관리한다면 기존 이력과 실제 스키마를 대조한 뒤 적용 이력을 정리한다. 아래는 원격 적용 전의 2단계 검증 기록이다.

## 적용 범위

마이그레이션 `supabase/migrations/20261129120000_moduieum_map.sql`을 작성하고 격리된 로컬 PostgreSQL(PGlite)에서 적용했다. 원격 Supabase에는 DDL과 INSERT를 실행하지 않았다. 기존 테이블과 데이터의 전체 현황을 볼 수 있는 PostgreSQL 관리 연결이 없어 원격 변경 전 점검을 완료할 수 없었다.

| 테이블 | 역할 및 식별자 |
| --- | --- |
| `moduieum_sources` | 소스 파일, 추출 시각, SHA-256, 제공자, ODbL과 출처 표기. 스냅샷 해시를 출처 키로 사용 |
| `moduieum_verification_statuses` | `unverified`, `verified`, `rejected` |
| `moduieum_buildings` | 건물 이름과 GeoJSON 형상, 선택적 OSM 요소 유형·ID, 출처 및 검증 상태 |
| `moduieum_walk_nodes` | OSM 노드 ID, WGS84 좌표, 검토 구역, 연결 요소, 출처 및 검증 상태 |
| `moduieum_walk_edges` | OSM way ID와 0부터 시작하는 세그먼트 인덱스가 기본키. 양 끝 노드는 외래키. 유형, 길이, 보행 접근 상태, 원본 태그, 검증 상태를 보존 |
| `moduieum_accessibility_facilities` | 시설 유형, 선택적 OSM 요소 유형·ID, 건물/보행 노드 참조 또는 GeoJSON 형상, 출처 및 검증 상태 |

1단계 입력은 보행 그래프이므로 건물과 시설은 빈 테이블로 남겼다. 가져온 지도 행의 기본 상태는 `unverified`다. 휠체어는 원본의 정확한 `yes/no`만 boolean으로 변환한다. 숫자와 퍼센트 단위가 있는 경사만 `slope_percent`에 넣으며, 방향만 있거나 값이 없다면 `NULL`이다. 단차 미기록 값도 `NULL`이다. 접근성 원본 태그는 별도로 보존한다.

6개 테이블 모두 RLS를 활성화했다. 익명·인증 클라이언트에는 SELECT 권한과 조회 정책을 부여했다. 데이터 수정은 서버 역할과 관리자로 제한된다. Supabase 서비스 역할은 RLS를 우회하므로 `SUPABASE_SECRET_KEY`를 서버에서만 사용한다. 가져오기는 서버의 PostgreSQL 연결로 실행하며 API 비밀키가 필요하지 않다. [Supabase RLS 가이드](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 원격 연결 및 데이터 조회

- `.env`의 Supabase URL, 공개 키, 서버 키와 JWKS URL 설정을 확인했다. PostgreSQL 접속 URI와 Supabase 관리 토큰은 파일과 현재 프로세스 환경에서 확인되지 않았다. `psql`도 PATH에 없었다. 값은 기록하지 않았다.
- 공개 키로 Auth 설정을 조회해 HTTP 200을 받았다. 공개 키로 Data API 루트는 HTTP 401을 반환했다.
- 서버 키로 Data API 루트를 조회해 HTTP 200을 받았다. `moduieum_walk_nodes` 조회는 서버 키 사용 시 HTTP 404 / `PGRST205`를 반환했다. Data API에 테이블이 노출되어 있지 않음을 보여주며, 내부 테이블의 존재 여부나 기존 행 수를 확정할 수는 없다.

## 로컬 검증

| 항목 | 결과 |
| --- | --- |
| 노드 · 엣지 수 | 각각 0 → 7,847 / 0 → 8,247 |
| 출처와 재실행 | 첫 실행 출처 1행, 재실행 시 출처·노드·엣지 추가 각각 0행 |
| 참조 무결성 | 고아 엣지 및 연결 요소 불일치 0건. 존재하지 않는 노드 참조는 FK 오류 `23503` |
| 계단 및 미확인 값 | 계단 540개. 휠체어 `NULL` 8,246개, 원본 `yes` 1개. 경사 `NULL` 8,219개, 단차 `NULL` 8,247개 |
| 클라이언트 권한 | `anon`과 `authenticated` 모두 검증된 엣지 읽기 성공. INSERT, UPDATE, DELETE 모두 `42501`로 거부 |
| 기존 데이터 및 검증 상태 | 마이그레이션 전 만든 별도 테이블의 행 유지. 서버에서 지정한 `verified` 상태는 가져오기 재실행 후에도 유지 |

## 원격 적용 전 점검과 재실행

1. Supabase의 Connect 패널에서 직접 연결 또는 세션 풀러 URI를 확보한다. `psql`이 있는 관리 환경의 프로세스 변수 `SUPABASE_DB_URL`로 주입한다. 값은 저장소, 명령 기록, 채팅에 남기지 않는다. [Supabase PostgreSQL 연결](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. `python scripts/import_supabase_map.py --inspect`로 기존 테이블과 추정 행 수, 공개 스키마의 `moduieum_` 대상 이름을 조회한다. 이름 충돌이나 기존 지도 테이블이 발견되면 정확한 행 수 및 스키마와 백업을 확인하고 적용을 보류한다. 마이그레이션은 트랜잭션에서 새 이름만 생성하며, 기존 테이블을 변경하거나 삭제하지 않는다. 충돌 시 전체 트랜잭션을 롤백한다.
3. 점검 통과 후 프로젝트에서 사용하는 마이그레이션 절차로 SQL 파일을 적용한다. `python scripts/import_supabase_map.py --import`로 저장한다. 스냅샷 및 OSM ID로 소스와 엣지를 대조한다. 재실행 시 동일 키를 삽입하지 않고 기존 검증 상태 및 검토된 접근성 값을 유지한다. 같은 키의 출처 또는 기초 그래프 정보가 다르면 트랜잭션을 롤백한다.
4. 원격 DB에서 행 수, 외래키, 계단 및 NULL 카운트를 검증한다. 공개 키와 테스트 세션으로 조회 및 쓰기 차단을 각각 확인한 뒤 로컬 결과와 비교한다. 적용 후 되돌려야 할 경우 먼저 클라이언트 권한을 제거하여 노출을 중단하고, 운영자가 백업과 의존성을 확인한 뒤 별도 롤백을 결정한다.

