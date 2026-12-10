# ProofStack

[English](README.md) | [한국어](README.ko.md)

개발 상태(2026-10-27): Workflow 2는 체크포인트 3/7을 승인했습니다. 합성 정상 승인 참조에는
미해결 정확성 문제가 있어 승인 권한 구현으로 수용되지 않았습니다.
[완료 체크리스트](docs/development/completion-checklist.ko.md)에서 남은 작업과 구성요소 통과·
전체 검사 실패·중단 기록의 차이를 확인할 수 있습니다.

[![CI](https://github.com/Kwondh0321/proofstack/actions/workflows/ci.yml/badge.svg)](https://github.com/Kwondh0321/proofstack/actions/workflows/ci.yml)

ProofStack은 AI 에이전트를 관찰하고, 재현하고, 평가하고, 통제하며, 안전하게 출시하기
위한 오픈 소스 Agent Reliability Engineering 플랫폼입니다.

> [!IMPORTANT]
> ProofStack은 프로덕션 릴리스가 아닌 실험적 기반 단계에 있습니다. 현재 구현된 경로는
> 선택형 PostgreSQL 영속 저장소, 범위 제한 워크로드 API 키, OIDC 브라우저 세션 백엔드,
> 제한된 OTLP/HTTP 트레이스 수집과 보존 정책에 안전한 분류 모델·도구 상호작용 캡처를
> 포함해 실제로 작동하고 검증됩니다. 캡처 경로는 API·SDK에서 사용할 수 있고 암호화된
> artifact 소유권, revocation, export, 조정 복구까지 검증됩니다. 실험적 영속 replay는
> 정확한 release·plan을 게시하고 제한된 job, budget, lease, cancellation, usage,
> observation, 암호화된 결과 artifact를 영속화하며 별도 worker·target 프로세스를 실행합니다.
> 프레임워크 독립적인 비모델 평가 primitive는 이제 안전한 applicability, digest에 결합된
> exact·JSON Schema oracle, 명시적 reference aggregate, 권한 우선 불변 graph repository와
> 제한된 application use case를 제공합니다. graph는 이제 PostgreSQL에 영속화되고 exact-version
> API·TypeScript SDK로 노출되며 worker 소유 evidence write와 별도 database 권한으로 분리됩니다.
> 모델 보조·인간 평가는 정확한 model, prompt, tool, qualification, calibration, blinding, critique,
> independence, counterevidence, 책임 있는 review record를 추가합니다. service-backed 기준 흐름은
> 의도적으로 ineligible 상태를 유지하고 재시작 뒤 모든 digest를 다시 읽습니다. 로컬 기준 구현은
> OS sandbox, 상시 scheduling worker 배포, 프로덕션 key provider 또는 프로덕션 live-provider
> 통합이 아닙니다.
> 조정된 기준 백업과 격리 복원은 공급자별 프로덕션 재해 복구를 의미하지 않습니다. 정확한
> baseline/candidate comparison 기준 구현은 이제 기본 repository-backed composition에서 정확히
> 보존된 upstream record를 해석하고 불변 definition·snapshot·result를 PostgreSQL, 제한된
> HTTP/OpenAPI route, workspace TypeScript SDK, digest·lineage 검증 operator view로 노출합니다.
> 불변 release candidate와 versioned release policy definition도 엄격한 contract, authority
> 해석, 전용 PostgreSQL role, append-only storage, HTTP/OpenAPI, SDK, recovery, clean-checkout
> restart 경계를 통과합니다. 기준 흐름의 policy source·reviewer record와 installation registry는
> synthetic이며, 정의 발행은 candidate를 평가하거나 무엇을 승인·집행·release하지 않습니다.
> 명시적으로 요청한 정책 평가는 guarded sealed input·정확한 규칙 증거·별도 worker 권한·제한된
> API/SDK·복구·인증된 기여자 검사를 보존합니다. SDK는 package registry에 배포되지 않았습니다.
> 콘솔 로그인 연동, approval, decision, release gate도 완성된 기능으로 표시하지 않습니다.

## ProofStack이 필요한 이유

에이전트를 운영하는 팀에는 로그와 대시보드 이상의 것이 필요합니다. 다음 다섯 가지
질문에 답할 수 있는 검증 가능한 증거가 필요합니다.

1. 에이전트가 무엇을 했는가?
2. 왜 그 경로를 선택했는가?
3. 결과가 정확하고 안전하며 경제적이었는가?
4. 해당 실행을 재현할 수 있는가?
5. 이 버전을 프로덕션에서 실행하도록 허용해도 되는가?

ProofStack은 다음과 같은 연속적인 신뢰성 순환 구조를 중심으로 설계됩니다.

`관찰 -> 재현 -> 평가 -> 집행 -> 출시 -> 학습`

구현된 Workflow 1 기준 흐름은 도구를 사용하는 에이전트를 계측하고, 연결 관계가 보존된
evidence trace를 검사하고, 실패를 불변 회귀 fixture로 전환하고, 정확 recorded replay와
보존 evidence 평가를 수행한 뒤 설명적인 baseline/candidate comparison을 도출합니다. 이
흐름은 release를 차단하지 않습니다. 정책 집행과 책임 있는 release 결정은 Workflow 2에
남아 있습니다.

## 현재 작동하는 기능

| 영역 | 기반 단계의 기능 |
| --- | --- |
| 계약 | W3C 트레이스 식별자를 사용하는 엄격하고 버전이 명시된 공급자 중립 `EvidenceEnvelope` |
| 코어 | 테넌트 범위 인가, 멱등 수집, 충돌 감지, 원자적 배치 처리 |
| API | 상태 확인, 직접 JSON 수집, 정확 trace·Workflow 1 record 조회, 제한된 control-plane mutation, 안정적인 문제 문서, OpenAPI 3.2 |
| OTLP 상호운용성 | OTLP 1.11 트레이스 JSON/Protobuf, gzip, 부분 성공, 제한된 정규화, 인증된 범위 라우팅 |
| 영속성 | 체크섬 검증 PostgreSQL 마이그레이션, 강제 RLS, 불변 증거, 원자적 아웃박스 |
| 전달 상태 | 임대형 아웃박스 재시도, 독성 메시지 가시성, 단조 커서, 소비자 처리 기록 |
| 워크로드 아이덴티티 | 일회 표시 API 키, 제한된 위임, 메모리 경질 해시, 회전·폐기·감사, 격리된 DB 접근 |
| 사용자 아이덴티티 | OIDC Authorization Code + PKCE, 명시적 발급자/주체 바인딩, 암호화된 일회성 트랜잭션, 권위 있는 폐기 가능 세션, CSRF 방어 |
| 아티팩트 수명주기 | 선택형 분류 메타데이터, 봉투 암호화, 불변 S3 호환 객체, PostgreSQL 툼스톤과 삭제 영수증 |
| 아티팩트 운영 | 범위 제한 복구, 보존 기간 처리, 중단 업로드 정리, 삭제 재시도, 참조 키 점검 |
| 복구 | Fail-closed PostgreSQL 덤프, 정규 복구 매니페스트·인벤토리, 빈 대상 조정 복원, 감사 가능한 replay epoch fencing, 신규 역할, 테넌트 적대적 검증 |
| 회귀 카탈로그 | 메모리, PostgreSQL, API, OpenAPI, SDK, outbox, 복구 경계를 통과하는 불변 관측 트레이스 스냅샷과 순서가 있는 dataset 버전 |
| 상호작용 캡처 | Fixture 소유 분류 모델·도구 attempt, 정확 artifact 계보, metadata/content export, revocation, purge, 복구 |
| 기록 경계 replay | 엄격한 전체 content 사전 검사, 순서가 있는 정확 정규화 요청 일치, live fallback 부재, 협력적 고정 runtime input, bounded 또는 unknown 결과 |
| 영속 replay job | 불변 release·plan, 유한 다차원 budget, fenced lease·restore epoch, cancellation, 사전 선언 retry·effect rule, usage 조정, 별도 worker·target 프로세스, 영속 결과 artifact |
| 비모델 평가 primitive | total tri-state applicability, digest 등록 exact-byte·제한형 JSON Schema oracle, 정확한 다섯 verdict count, assumption이 확인된 Wilson interval |
| 평가 graph 경계 | 불변 record 16종, memory·PostgreSQL 정확 scope repository, 권한 우선 server authorship, RLS, lineage, idempotency, outbox, recovery |
| 평가 service 진입 | exact-version API·fail-closed SDK, 별도 최소 권한 evaluation-worker storage 권한, 다섯 verdict 논쟁 흐름, restart read-back |
| 모델·인간 assurance | 엄격한 record 13종, 정확한 model/prompt/tool lineage, 필수 slice qualification, calibration 호환성, blinded order swap, 독립 critique, reviewer 책임성, 보수적 assessment |
| Assurance 권한 | API capability 검사, RLS, append-only lineage, recovery, 전체 restart read-back을 갖춘 kind별 control·model-worker·human-review PostgreSQL role |
| 정확 evidence comparison | Repository-backed 보존 source 해석, 엄격한 definition·snapshot, 정확 case pairing·산술, 불변 memory·PostgreSQL repository, HTTP/OpenAPI, workspace SDK, digest 검증 operator view |
| Release candidate | 정확한 checkout commit·tree, runtime identity, 보존 Workflow 1 lineage, 불변 memory·PostgreSQL record, API·SDK, restart read-back, recovery |
| Release policy definition | 유한 non-executable rule, 정확한 applicability·authority reference, 독립 source-review lineage, 전용 author storage authority, 불변 lifecycle, API·SDK, restart read-back, recovery |
| TypeScript SDK | 식별자 생성, 제한된 telemetry 전달, 명시적 인증 모드를 사용하는 fail-closed 정확 버전 regression·replay·evaluation·model-assurance·comparison·release-candidate·release-policy·[policy-evaluation control/조회 client](docs/development/workflow-2-policy-evaluation-sdk.ko.md) |
| 콘솔 | 임시 telemetry, 분류된 평문, release control 없이 실제 API 상태, 정확 linked trace, digest·lineage 검증 comparison 조회 |
| 예제 | 실제 trace, evidence-only 회귀, 캡처-기록 replay, 영속 성공·취소·stale-fence 복구, 논쟁 가능 evaluation·assurance, 정확 synthetic comparison, 일회성 보존 Workflow 1·release-candidate·policy-publication acceptance 경로 |
| 엔지니어링 | 모노레포 경계, 엄격한 TypeScript, 커버리지, 프로덕션 빌드, 고정된 CI 액션 |
| 보안 | 명시적 위협 모델, 안전하지 않은 프로덕션 시작 거부, 의존성·비밀·CodeQL 검사 |

엔드투엔드 기반은 의도적으로 적은 의존성만 요구합니다.

```mermaid
flowchart LR
    A[관찰 대상 에이전트] -->|EvidenceRecord| S[TypeScript SDK]
    S -->|제한된 배치| H[Fastify API]
    T[OTLP 익스포터 또는 컬렉터] -->|OTLP/HTTP 트레이스| H
    H -->|PrincipalContext| C[코어 유스케이스]
    C -->|테넌트 범위 포트| R{증거 저장소}
    R --> M[(메모리 빠른 시작)]
    R --> P[(PostgreSQL)]
    P --> X[(트랜잭션 아웃박스)]
    H --> Q[(Replay definition과 job)]
    Q --> RW[최소 권한 replay worker]
    RW --> TP[정확한 target 프로세스]
    W[운영자 콘솔] -->|검증된 응답| H
    H --> O[OpenAPI 계약]
```

메모리 어댑터는 의존성 없는 빠른 시작을 제공합니다. PostgreSQL 어댑터는 영속 저장
선택지이며, 마이그레이션 무결성, 데이터베이스 수준 테넌트 격리, 불변 증거,
증거·아웃박스 원자적 기록, 서로 격리된 최소 권한 런타임 역할을 실제 PostgreSQL
테스트로 검증합니다. 실험적 API 키 모드는 워크로드에 대해 엔드투엔드로 작동합니다.
OIDC 브라우저 API도 서버 측 바인딩과 세션을 사용해 작동하지만, 실제 공급자 배포 검증과
운영자 콘솔 로그인 연동은 아직 완료되지 않았습니다. Artifact lifecycle과
interaction-capture 연산은 도메인 라이브러리·일회성 운영 명령뿐 아니라 API와 TypeScript
SDK에서도 사용할 수 있습니다. 지속적인 유지보수 스케줄링과 프로덕션 외부 키 공급자는
아직 완료되지 않았습니다.
제한된 OTLP/HTTP 트레이스 프로필은 표준 JSON 또는 바이너리 Protobuf 익스포터 요청을
`/v1/traces`에서 받습니다. OTLP/gRPC, 트레이스 이외 신호, 분산 할당량, 프로덕션 컬렉터
검증 매트릭스는 구현 완료 범위에 포함되지 않습니다.

## 빠른 시작

요구 사항: Node.js 24 이상, pnpm 11.24.0.

CI 런타임을 재현하려면 `.nvmrc`의 정확한 Node.js 버전(현재 24.19.0)을 사용하세요.

```bash
git clone https://github.com/Kwondh0321/proofstack.git
cd proofstack
pnpm install --frozen-lockfile
pnpm check
pnpm dev
```

API는 <http://127.0.0.1:4318>, 기계 판독 가능한 계약은
<http://127.0.0.1:4318/openapi.json>, 콘솔은 <http://127.0.0.1:3000>에서 시작합니다.

API를 실행한 상태에서 다른 터미널을 열어 실제 SDK 트레이스를 전송합니다.

```bash
pnpm example:basic-agent
```

Evidence transport는 HTTP 리디렉션을 거부하고 브라우저의 자동 자격 증명을 전송하지 않습니다.
최종 수집 endpoint를 직접 설정하세요. 원격 endpoint는 HTTPS를 사용하고,
로컬 개발에서는 명시적인 loopback HTTP를 사용할 수 있습니다.

이어서 첫 번째 Workflow 1 수직 흐름을 실행합니다.

```bash
pnpm example:incident-to-regression
```

두 번째 명령은 실패 트레이스를 전송하고, 정확한 evidence-only fixture 하나를 고정하고,
dataset 버전 하나를 발행한 뒤 두 버전을 다시 조회해 불변 digest를 출력합니다. 권한,
멱등성, 실패, 비재현 경계는
[사고-회귀 가이드](docs/guides/incident-to-regression.ko.md)를 참고하세요.

서버나 데이터베이스를 시작하지 않고 실제 exact comparison engine을 실행하려면 다음 명령을
사용합니다.

```bash
pnpm example:comparison-control-flow
```

기본 실험은 synthetic baseline `125 ms`와 candidate `100 ms` evidence를 동결하고 정확한
`-25 ms` delta를 도출하고 불변 결과를 저장한 뒤 다시 읽습니다. 입력값 변경 방법과 정확한
제한은 [comparison 실험 가이드](docs/guides/comparison-control-flow.ko.md)를 참고하세요.

같은 comparison을 실제 HTTP API와 운영자 console을 거쳐 시험하려면 서로 다른 terminal에서
아래 두 명령을 계속 실행한 뒤
<http://127.0.0.1:3011/comparisons/result_latency_service>를 여세요.

```bash
PROOFSTACK_WEB_PORT=3011 pnpm example:comparison-api
pnpm --filter @proofstack/web exec next dev --port 3011
```

3011번 port는 기본 3000번 port가 이미 사용 중일 때 충돌을 피하기 위한 선택 경로일 뿐입니다.
API 기반 demonstration은 synthetic·memory-only입니다. 예상 결과, 입력 변경, 종료 방법,
의도적으로 보장하지 않는 production 범위는 위 가이드에서 확인할 수 있습니다.

정확한 공급자 중립 모델·도구 상호작용 경계를 캡처한 뒤 폐기하려면 다음을 실행합니다.

```bash
pnpm example:interaction-capture
```

예제는 전용 분류 artifact 11개를 저장하고, 불변 `recorded_interactions` successor를
발행하고, 평문 없는 metadata export와 명시적으로 승인한 정확 content export를 검증하고,
API 프로세스 밖에서 정확 기록 모델·도구 흐름 하나와 강제 mismatch 하나를 실행한 뒤 전체
소유 집합을 tombstone·purge합니다. 권한과 실패 동작은
[상호작용 캡처 가이드](docs/guides/interaction-capture.ko.md),
[기록 경계 replay 가이드](docs/guides/recorded-boundary-replay.ko.md), 설정과 문제 해결은
[로컬 개발 가이드](docs/development/local-development.md)를 참고하세요.

영속 replay 기준 구현에는 PostgreSQL·S3 호환 profile이 필요하므로 별도 설정 절차가
있습니다. 정확한 target release·plan을 게시하고, 별도 worker·target 프로세스를 통해 성공,
취소, 만료 lease 복구 job을 실행하며, 성공 전에 각 terminal report를 영속화합니다.
[영속 replay 가이드](docs/guides/durable-replay.ko.md)를 따르세요. 가이드의 로컬 credential과
제한된 process profile을 프로덕션 설정 또는 격리로 간주하면 안 됩니다.

모델 보조·인간 평가 기준은 자체 완결된 PostgreSQL integration harness입니다. 서로 분리된
control·model-worker·human-review role을 만들고, injection, calibration, order, independence,
counterevidence, provider failure, dissent signal을 보존하고, API 재시작 뒤 모든 digest를 다시
읽습니다. [모델 보조·인간 평가 가이드](docs/guides/model-assisted-human-evaluation.ko.md)를
따르세요. 결정적 local provider와 synthetic reviewer를 사용하며 live model이나 프로덕션 identity
배포가 아닙니다.

보존된 전체 Workflow 1 그래프를 일회성 인프라에서 한 번 실행하려면
[Workflow 1 수용 가이드](docs/guides/workflow-1-acceptance.ko.md)를 따르세요. 단일 root 명령이
무작위 loopback port를 선택하고 성공·실패 시 격리된 PostgreSQL·object-storage volume을
삭제하므로, 장시간 실행되는 site나 고정 application port가 필요하지 않습니다.

## 저장소 구성

```text
apps/api                 HTTP 컴포지션 루트와 개발용 수집 API
apps/web                 서버 렌더링 운영자 콘솔
packages/contracts       런타임 스키마, 공개 타입, 인증 컨텍스트, OpenAPI 생성
packages/core            프레임워크 독립적인 인가 및 증거 유스케이스
packages/source-authority  범위가 고정된 local Git·선언된 candidate reference 권한 adapter
packages/datasets        불변 회귀 정의, 이진 인코딩, 공개 검증 벡터
packages/replay          정규 bounded-replay 정의와 fail-closed 기록 실행
packages/policy-evaluation  도메인 간 증거 기록 그래프 수집; 릴리스 결정 기능은 아님
packages/artifacts       암호화 콘텐츠 수명주기, 인가, 저장소 포트
packages/postgres        영속 저장소, 마이그레이션, 전달 상태, 런타임 역할
packages/recovery        조정된 복구 매니페스트, 객체 인벤토리, 무결성 검증
packages/s3              불변 S3 호환 아티팩트 객체 어댑터
services/artifact-maintenance  범위 제한 일회성 수명주기·키 안전 명령
services/recovery        안전한 논리 DB 작업과 격리 복구 리허설
services/replay-worker   Fenced 영속 attempt 실행, accounting, boundary supervision
services/evaluation-worker  최소 권한 비모델 evaluation evidence recorder
services/model-evaluation-worker  최소 권한 model execution evidence recorder
sdks/typescript          공급자 중립 telemetry·정확 Workflow 1 control-plane client
examples/basic-agent     검증된 SDK-API 트레이스 예제
examples/incident-to-regression  실행 가능한 evidence-only 회귀 카탈로그 흐름
examples/interaction-capture  공급자 중립 캡처, 기록 replay, mismatch, 폐기 흐름
examples/durable-replay  영속 성공, 취소, stale-fence 복구, 결과 흐름
examples/evaluation-control-flow  논쟁 가능 비모델 service·restart 흐름
examples/model-assurance-control-flow  적대적 모델·인간 assurance·recovery 흐름
examples/comparison-control-flow  정확 synthetic baseline/candidate engine 실험
docs/architecture        번호가 지정된 아키텍처 결정 기록
docs/operations          배포 계약과 운영자 절차
docs/product             제품 헌법과 의존 순서가 명시된 로드맵
docs/security            신뢰 경계, 위협, 통제, 프로덕션 게이트
scripts                  저장소 수준 아키텍처 경계 검사
```

내부 의존성 방향은 `pnpm check`에서 강제됩니다. 애플리케이션이 프레임워크 또는 저장소
관심사를 계약과 코어 로직에 조용히 유출할 수 없습니다.

## 타협하지 않는 불변 조건

- 테넌트 소유권은 클라이언트 페이로드가 아니라 서버에서 인증된 컨텍스트로 지정합니다.
- 수신된 증거는 불변이고 멱등성을 가지며, 동일한 이벤트 ID를 다른 내용으로 재사용하면
  거부합니다.
- 텔레메트리 장애는 기본적으로 관찰 대상 워크로드를 중단시키지 않습니다.
- 필수 정책 집행 기능이 구현되면 해당 기능은 fail-closed 방식으로 동작합니다.
- 민감한 콘텐츠 수집은 명시적으로 선택해야 하며 메타데이터 중심 증거와 분리합니다.
- 실험적이거나 예정된 기능은 현재 상태를 숨기지 않고 표시합니다.

넓은 범위의 변경을 시작하기 전에 [제품 헌법](docs/product/constitution.md)을 읽어주세요.
중요한 기술적 결정은 [ADR](docs/architecture/README.md)에 기록하며, 기능 순서와 승인
조건은 [로드맵](docs/product/roadmap.md)에 정의합니다.

[Foundation 1 감사 기록](docs/development/foundation-1-audit.md)에는 영구 저장소 개발 전에
해결한 교차 계층 문제와 여전히 프로덕션 사용을 막고 있는 제한사항이 정리되어 있습니다.
[Foundation 2 영속 코어 감사 기록](docs/development/foundation-2-durable-core-audit.md)에는
남은 단계를 완성했다고 주장하지 않으면서 PostgreSQL과 전달 상태의 승인 근거를 정리합니다.
[Foundation 2 아이덴티티 감사 기록](docs/development/foundation-2-identity-audit.md)에는
워크로드·브라우저 아이덴티티 체크포인트의 승인 근거와 남은 배포 제한사항을 정리합니다.
[Foundation 2 아티팩트 감사 기록](docs/development/foundation-2-artifact-audit.md)에는 API 또는
프로덕션 키 결합을 완성했다고 주장하지 않으면서 암호화 수명주기와 운영자 체크포인트의
승인 근거를 정리합니다.
[Foundation 2 OTLP/HTTP 감사 기록](docs/development/foundation-2-otlp-audit.md)에는 승인된
트레이스 상호운용성 체크포인트, 독립 익스포터 검증 근거와 남은 프로덕션 제한사항을
정리합니다.
[Foundation 2 복구·격리 감사 기록](docs/development/foundation-2-recovery-audit.md)에는 조정된
빈 대상 복원, 마이그레이션·테넌트 경계, 단계 종료 승인과 프로덕션 준비 완료를 막는
제한사항을 정리합니다.
[Workflow 1 회귀 카탈로그 감사 기록](docs/development/workflow-1-regression-catalog-audit.ko.md)은
불변 evidence-only 카탈로그 체크포인트만 승인하고 아직 남은 재현·평가·비교 작업을
명시합니다.
[Workflow 1 상호작용 캡처 감사 기록](docs/development/workflow-1-interaction-capture-audit.ko.md)은
분류되고 fixture가 소유하는 상호작용 증거를 승인하지만 실행 가능한 replay 권한은
명시적으로 승인하지 않습니다.
[기록 경계 replay 진입 감사 기록](docs/development/workflow-1-recorded-replay-entry-audit.ko.md)은
체크포인트의 진입 게이트를 정의합니다. 완료된
[기록 경계 replay 감사 기록](docs/development/workflow-1-recorded-replay-audit.ko.md)은 동일
process 제한을 명시한 정확 기록 일치를 승인하지만 영속 job, 평가, release 권한은 승인하지
않습니다.
[영속 replay job 진입 감사 기록](docs/development/workflow-1-durable-replay-entry-audit.ko.md)은
체크포인트의 release, budget, fencing, cancellation, worker, persistence, recovery, 권한 게이트를
정의합니다. 완료된
[영속 replay job 감사 기록](docs/development/workflow-1-durable-replay-audit.ko.md)은 green 로컬·
service gate를 근거로 bounded 실행 경계를 승인하지만 evaluation, approval, release,
production-readiness 주장은 승인하지 않습니다.
[비모델 평가 primitive 가이드](docs/guides/non-model-evaluation-primitives.ko.md)는 승인된
service-backed 체크포인트보다 앞선 core 전용 applicability·oracle·aggregate 경계를 설명합니다.
[평가 저장소·유스케이스 가이드](docs/guides/evaluation-repository-and-use-cases.ko.md)는 불변 graph
port, 권한 우선 server authorship, memory·PostgreSQL adapter conformance와 service 경계를
설명합니다.
[서비스 기반 평가 제어 흐름 가이드](docs/guides/evaluation-control-flow.ko.md)는 stale source,
counterevidence, disagreement, 낮은 coverage, ineligible 결론을 보존하면서 exact API, SDK,
worker role, PostgreSQL, restart 경로를 실행합니다.
완료된
[기준·비모델 평가 감사 기록](docs/development/workflow-1-criteria-evaluation-audit.ko.md)은 이
불변 evidence·eligibility 경계를 승인하지만 model-assisted evaluation, comparison, policy,
approval, release, production-readiness 주장은 승인하지 않습니다.
[모델 보조·인간 평가 가이드](docs/guides/model-assisted-human-evaluation.ko.md)는 제한된 local
provider, model-worker, human-review, authority, failure, restart 흐름을 설명합니다. 완료된
[모델 보조·인간 평가 감사 기록](docs/development/workflow-1-model-human-evaluation-audit.ko.md)은
이 논쟁 가능한 assurance 체크포인트를 승인하지만 baseline/candidate 제품 비교, policy, approval,
release, live-provider, production-readiness 주장은 승인하지 않습니다.
완료된
[baseline/candidate comparison 감사 기록](docs/development/workflow-1-baseline-candidate-comparison-audit.ko.md)은
불변 설명형 comparison 경계를 승인하지만 policy, approval, release, causal,
production-readiness 주장은 승인하지 않습니다. 완료된
[Workflow 1 엔드투엔드 감사](docs/development/workflow-1-audit.ko.md)는 제한된 참조
사고→비교 단계를 승인하고 워크플로 2 개발 진입을 열지만 정책, 승인, 배포, 릴리스,
production-readiness 주장은 계속 승인하지 않습니다.
[Workflow 2 진입 감사](docs/development/workflow-2-entry-audit.ko.md)는 이 후속 작업의 권한
분리와 의존성 순서가 고정된 7개 gate를 정의합니다.
[불변 release candidate 가이드](docs/guides/workflow-2-release-candidate.ko.md)는 policy,
approval, decision, attestation, CI enforcement, deployment, production-readiness 주장을 승인하지
않으면서 완전히 보존된 Workflow 1 graph에 대해 첫 번째 제한된 subject slice를 실행합니다.
완료된 [release-candidate 감사](docs/development/workflow-2-release-candidate-audit.ko.md)는 이 첫
번째 제한된 체크포인트를 승인하고 versioned policy-definition 개발 진입을 엽니다.
[버전 정책 정의 진입 감사](docs/development/workflow-2-policy-definition-entry-audit.ko.md)는 평가나
release authority를 주장하지 않은 채 유한 non-executable rule vocabulary, installation·source
authority, 불변 lifecycle, 전용 author boundary, 실행 가능한 exit gate를 고정합니다.
[불변 release-policy 가이드](docs/guides/workflow-2-release-policy.ko.md)는 policy-evaluation,
approval, decision, attestation, CI enforcement, deployment, production-readiness 주장을 승인하지
않으면서 보존 source, reviewer, installation, 발행, 철회, restart 경로를 실행합니다.
완료된 [정책 정의 감사](docs/development/workflow-2-policy-definition-audit.ko.md)는 Workflow 2
두 번째 체크포인트의 승인, 해결한 교차검증 발견 사항, 정확한 커밋의 발행 gate, 유지하는
한계를 기록합니다. 정책 평가는 별도 완료 조건을 따르며, 정의 승인이 정책의 올바름,
충족 여부, 출시 권한을 증명하지는 않습니다.
[정책 평가 진입 감사](docs/development/workflow-2-policy-evaluation-entry-audit.ko.md)는 고정 입력
선택, 정확한 연산, 누락 처리, 선언적 승인 전제조건, 별도 worker 권한, 영속 실행과 acceptance
gate를 고정합니다. 구현 진입만 승인하며 구현된 evaluator나 출시 결정을 주장하지 않습니다.
[comparison 선택 기반 기능](docs/development/workflow-2-policy-evaluation-comparison-selection.ko.md)은
candidate가 선언한 전체 comparison 집합을 조사해 `unique`, `missing`, `ambiguous`, `unresolved`를
보존하지만 전체 계보 검증이나 봉인된 입력을 주장하지 않습니다.
[comparison 계보 검증 기반 기능](docs/development/workflow-2-policy-evaluation-comparison-lineage.ko.md)은
정확한 정의와 snapshot을 검증하고 선택한 결과를 다시 도출하며 candidate 소유 dataset·target·
assurance 참조를 결속한 뒤 제한된 직접 출처 frontier를 만듭니다. 하위 record가 이미 검증되거나
봉인되었다고 주장하지 않습니다.

## 현재의 경계

현재 빌드는 콘솔에 연동된 OIDC 로그인, 프로덕션 외부 artifact 키 공급자, 지속적으로
스케줄된 artifact 워커, OTLP/gRPC 또는 trace 이외 신호 수집, 배포된 outbox 발행 서비스,
상시 scheduling 프로덕션 replay-worker 배포, OS·container 격리 target·evaluator worker,
프로덕션 live-provider model evaluation, 정책 집행, 지속적인 공급자별 재해 복구,
프로덕션 배포 artifact를 제공하지 않습니다. 불변
evidence-only 회귀 버전, fixture 소유 분류 상호작용 캡처, 기록 경계 replay, 별도 로컬
프로세스를 사용하는 bounded 영속 replay job은 workload API key·OIDC browser 인증,
artifact lifecycle, OTLP/HTTP trace profile과 함께 구현되고 검증되었습니다. 비모델 평가
primitive와 model/human assurance contract, 권한 우선 불변 graph, 영속 PostgreSQL adapter,
exact-version API·SDK, kind별 storage authority, 전용 worker, restart read-back도 구현되고
검증되었습니다. Repository-backed exact comparison source 해석, 불변 comparison record,
제한된 API·OpenAPI operation, workspace SDK method, 읽기 전용 operator projection도 구현되고
검증되었습니다. 엄격한 release-candidate contract, exact source 해석, append-only memory·
PostgreSQL storage, bounded API·SDK operation, restart read-back, 빈 target predecessor recovery도
policy와 독립적인 Workflow 2 subject로 구현되고 검증되었습니다. Versioned release-policy
contract, 유한 non-executable rule, 정확한 installation·qualified source authority, append-only
memory·PostgreSQL storage, 전용 policy-author role, 제한된 HTTP/OpenAPI·SDK operation, 불변
withdrawal history, restart read-back, recovery, clean-checkout acceptance도 definition-only
Workflow 2 경계로 구현되고 검증되었습니다.
[승인 완료 검증 수정](docs/development/workflow-acceptance-completion.ko.md)은 이전 모드 전달의
한계를 보존하고 요청한 분기의 정확한 완료 증거를 요구합니다.
[인증된 정책 기여자 흐름](docs/development/workflow-2-policy-evaluation-acceptance.ko.md)은
보존 그래프·범위 제한 API 키 SDK·별도 워커를 연결합니다.
[정책 평가 완료 감사](docs/development/workflow-2-policy-evaluation-audit.ko.md)는 요구사항별
증거·실패 수정·정확한 커밋의 게시 조건·한계를 기록하며 제한된 세 번째 checkpoint를 승인합니다.
게시 조건을 통과한 뒤 책임 있는 결정과 범위가 제한된 승인 단계에 진입합니다. 과거
선행조건 문서의 범위는 이 감사나 현재 로드맵을 대체하지 않습니다.
기준 흐름은 synthetic
evidence와 결정적 local model provider를 사용할 뿐,
OS sandbox에서 임의 evaluator를 실행하거나 source authority를 자동 판정하거나 실제 reviewer
전문성을 검증하거나 workspace SDK를 package registry에 배포하거나 candidate를 위한 release
policy를 자동 선택하거나 설명형 comparison을 release decision으로 재해석하지 않습니다.
Replay 결과는
OS 수준 네트워크·filesystem·process·dependency 격리를 주장하지 않습니다. 기본 content
inspector는 구조화된 자격증명 필드를 거부하고
설정형 scanner를 지원하지만 임의 opaque byte에 비밀이 없음을 증명할 수는 없습니다.
Scanner 적합성 검증, 분산 할당량, 프로덕션 exporter·collector matrix는 배포 책임입니다.
Foundation 2의 조정 복구 기준은 고정된 CI 서비스에서 구현되고 검증되었지만 외부 키
복구, 불변 공급자 백업, 측정된 RPO/RTO, off-site 보존, 반복 배포 리허설은 운영자가
책임져야 합니다. 남은 기능은 명시된 의존 순서를 따르며 로드맵의 보안·호환성 게이트를
건너뛸 수 없습니다.

## 기여와 보안

검토 가능한 변경을 만들기 전에 `pnpm check`를 실행하고, 하나의 커밋에는 하나의 일관된
결정만 담아주세요. 전체 절차는 [CONTRIBUTING.md](CONTRIBUTING.md)를 참고하세요.

보안 취약점을 공개 이슈로 보고하지 마세요. [SECURITY.md](SECURITY.md)의 절차를 따르고
[기반 위협 모델](docs/security/threat-model.md)을 검토하세요.

## 라이선스

Apache License 2.0을 적용합니다. 자세한 내용은 [LICENSE](LICENSE)를 참고하세요.
