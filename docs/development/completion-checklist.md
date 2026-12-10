# Development completion checklist

[English](completion-checklist.md) | [한국어](completion-checklist.ko.md)

Status reconciled: 2026-12-10. Serverbook and GitHub main were synchronized at
`eb7617f8c3929b8bbf6e1b240203b90628c31ccb` before this documentation update.
The two uncommitted failing regression cases below were recorded in the original cloud worktree.
The historical execution results and audit decisions remain attributable to their source revisions.

## Progress and meaning of completion

The requested objective covers the remaining Workflow 2 checkpoints, earlier-stage independent
re-audits, and measurement-gated Scale and ecosystem work. A green component does not finish it.

| Stage | Recorded status | Remaining boundary |
| --- | --- | --- |
| 1. Foundation 1 | Historical acceptance | Re-audit the current product; keep the original audit's limits. |
| 2. Foundation 2 | Historical acceptance | Current recovery, isolation and deployment limits need reconciliation; no production RPO/RTO claim. |
| 3. Workflow 1 | Historical acceptance | Current cross-layer re-audit remains part of the objective. |
| 4. Workflow 2 | 3/7 accepted checkpoints | Checkpoints 4–7 and the stage exit remain open. |
| 5. Scale and ecosystem | No recorded stage acceptance | Measurements must justify bounded implementation and its acceptance criteria. |

Workflow 2 is **42.9% by accepted checkpoint count**, not by effort, code volume or test coverage.
There is no established effort percentage for checkpoint 4 or a validated stage-5 completion
percentage. The [roadmap](../product/roadmap.md) and original entry/exit audits retain authority;
this checklist does not silently change their requirements.

## Current source and verification evidence

The cloud-local receipts below are retained under `/workspace/proofstack-cloud/logs/`. They are
not repository files or portable GitHub artifacts. Receipt `finished_at` values are UTC; existing
filename date labels are not a substitute for that field. No tests or remote checks were rerun
for this documentation reconciliation.

| Recorded source or working change | Evidence | Interpretation |
| --- | --- | --- |
| Clean `f1496ec` | `owning-approval-subject-f1496ec-exact-full-check-20261023`: exit 0; 18,478 package + 16 runner tests; 31 builds; 93 static and 29 unit tasks, zero cached | Historical full local pass. Recorded CI had all 13 jobs and the CodeQL job successful; the then-pending Security workflow envelope was separately documented. This is not a full pass for later approval changes. |
| Pre-commit normal-approval working change, recorded HEAD `f1496ec` with nonempty diff | `normal-approval-final-boundaries-coverage-20261023`: 442 passed, all coverage metrics 100%; artifact counterpart: 299 passed, all metrics 100% | Component evidence for the later `2cd14c9` change. Do not label it a clean-`f1496ec` execution or complete current approval acceptance. |
| Pre-commit API dependency patch, recorded HEAD `2cd14c9` with nonempty diff | `api-runtime-patches-api-coverage-20261023`: 310 passed; production/all-dependency low audits exited 0 | Component evidence for the later `7571fab` patch. Audit results describe that observed dependency graph and time, not future advisory feeds or all GitHub alerts. |
| Clean `7571fab` | `normal-approval-7571fab-exact-full-check-20261023`: exit 1; static 93/93 passed; core 4,955 passed / 1 timeout; 10 other package tasks completed | Full local check **failed**. The existing compound three-tenant case exceeded 5,000 ms. Remaining package tasks were not complete. |
| Pre-commit test-only change, recorded HEAD `7571fab` with nonempty diff | `tenant-collision-independent-scenarios-focused-20261023`: 23 passed | Focused evidence for `011d900`. All three tenants remain in one store; original readback assertions and default deadlines were retained. This is not a full repository pass. |
| Clean `011d900` | `normal-approval-011d900-exact-full-check-20261023`: exit -15; 16 runner tests, no completed package suite | Intentionally **interrupted**, not passed. Static work and the full unit stage did not complete. |
| `011d900` plus the two uncommitted regressions | `normal-approval-owned-artifact-grant-race-red-20261023`: exit 1; 2 failed, 62 skipped | A current-authorization handling defect remains unresolved in the synthetic normal-approval reference. No correction or subsequent passing result is recorded. |

The recorded CI IDs for `011d900` are `39844085538` and Security `39844085578`.
On the later merge commit `eb7617f`, [CI](https://github.com/Kwondh0321/proofstack/actions/runs/47354839627)
passed all 13 jobs and [Security](https://github.com/Kwondh0321/proofstack/actions/runs/47354839569)
passed CodeQL. The push skipped PR-only Dependency Review. These results cover PR #25 and its
merge baseline. The cloud-only C4 regressions still have no verified passing result.

## Checkpoint 4: accountable decisions and scoped approvals

Existing prerequisites include strict contracts and canonical vectors, captured decision/quorum
computation, original input storage/reservations, target selection, reviewer administration,
owning original evaluation reads, and synthetic approval/withdrawal components. They are not
checkpoint acceptance. The [decision entry audit](workflow-2-decision-entry-audit.md),
[normal reference](workflow-2-normal-approval-reference.md) and
[ADR-0064](../architecture/0064-compose-normal-approvals-with-owning-current-sources.md) define
their scopes and limits.

- [ ] Resolve the recorded normal-reference defect through permitted work and preserve its
  failing evidence; establish corrected behavior before depending on the component.
- [ ] Complete owning current selection, policy, reviewer, basis and original actor/control
  closure for normal approvals and known-rule exceptions. Preserve unavailable evidence,
  non-waivable rules, all four dispositions and immutable original evaluation outcomes.
- [ ] Complete native approval/withdrawal and decision publication with dedicated authority,
  retained transaction boundaries, original provenance, atomic records/intents and recovery.
- [ ] Complete authoritative decision input planning/reservations and conservative exact-subject
  decisions; a detached computed report is not publication authority.
- [ ] Complete authorization-first API/OpenAPI and bounded SDK request/read/lifecycle flows,
  with exact identities, pagination, byte limits and cleanup semantics.
- [ ] Complete a disposable contributor flow with the retained Workflow 1/2 graph, actual session
  actions, separately authorized publication, all dispositions, normal/exception paths,
  restart/readback and real-service race/recovery evidence. Synthetic fixtures stay labelled.
- [ ] Close the entry audit's entire adversarial matrix and a separate requirement-by-requirement
  exit review covering correctness, usability, open-source contribution and public claims.
- [ ] Record the final accepted source and its full local, service-backed, CI and CodeQL gates
  before marking checkpoint 4 accepted. No production deployment follows from acceptance.

## Checkpoints 5–7: dependency order remains unchanged

These are the existing [Workflow 2 entry gates](workflow-2-entry-audit.md), not newly accepted work.

| Checkpoint | Required deliverables and exit evidence | Dependency/blocker |
| --- | --- | --- |
| 5. Decision attestations | Exact decision/candidate subjects; versioned statements/envelopes; signer/verifier and trust/validity/revocation boundaries; immutable export/recovery/rotation; reject altered, mismatched or unauthorized material | Accepted checkpoint 4 and the checkpoint's own entry/exit gates. |
| 6. GitHub and generic CI | Least-privilege provider boundaries, bounded durable deliveries and exact source/attestation receipts; provider failures cannot fabricate policy outcomes; real authorized nonproduction acceptance | Accepted checkpoint 5. The user reported no dedicated nonproduction GitHub App/test repository; the local preparation worksheet is not registration or live evidence. |
| 7. Operations and stage exit | Immutable rollback subjects; scoped accountable break-glass; queue/availability/latency/staleness/delivery/false-block/missed-block/exception/recovery measurements; disposable end-to-end contributor flow and independent stage audit | Accepted preceding checkpoints, declared measurement methods and actual recorded results. Inline production enforcement remains a separate unopened boundary. |

### C6 setup prerequisites from the retained preparation worksheet

The task-local `GITHUB-APP-NONPRODUCTION-PREPARATION.md`, dated 2026-10-19, records a proposal,
not registration or live acceptance. The user's last recorded answer was that the dedicated App
and test repository were not prepared. Current resource availability was not rechecked here.

- [ ] An account/organization owner authorized to register and install the App, plus a dedicated
  disposable nonproduction repository. The proposed private test-repository name is not a created
  resource; do not treat the operating ProofStack repository as the live-write fixture.
- [ ] A dedicated private GitHub App, initially limited to Checks read/write and implicit Metadata
  read. Install it on only the selected test repository. Other permissions require justification
  from the completed adapter rather than a broad default grant.
- [ ] Nonsecret App ID, installation ID, repository owner/name and immutable repository ID.
  The adapter's eventual token scope must bind that installation and repository.
- [ ] A dedicated private key and a separate webhook secret, entered through the permitted secure
  configuration mechanism. The worksheet supplies no keys, tokens or finalized variable names.
- [ ] An approved reachable HTTPS endpoint with the implemented bounded durable ingress before
  enabling webhook delivery. Select events from the completed flow; no ready endpoint or active
  delivery is established by the worksheet.
- [ ] A reviewable live-test command, destination, exact source/attestation subject, expected check
  writes and applicable resource/write authorization before the nonproduction exercise. That
  future exercise has not occurred in this documentation pass.

## Earlier-stage re-audits and stage 5

- [ ] Reconcile current Foundation 1, Foundation 2 and Workflow 1 behavior against their original
  accepted limits. Historical checked boxes are not proof that those audits were rerun now.
- [ ] Finish the Workflow 2 stage exit before treating it as a usable reference for Scale entry.
- [ ] Produce reference-workflow measurements with source identity, fixtures, method, workload,
  sample counts and limits. Define acceptance targets before selecting outcomes.
- [ ] For each roadmap candidate, record the measured need, prerequisites, bounded implementation
  scope and entry/exit criteria before implementing it. An unsupported deferral is not completion.
- [ ] Implement and accept the justified work, then reconcile the complete objective and remaining
  external dependencies. Documentation alone cannot establish stage-5 100%.

The roadmap's eight candidate areas remain: ClickHouse; durable fan-out; distributed quotas;
regional residency; Python/framework adapters; Go/Rust only for a demonstrated TypeScript
bottleneck; plugin isolation/connector lifecycle; and enterprise identity/key/retention/export
capabilities. None earns acceptance merely by appearing in this list.

A measurement specification can advance the objective without running the blocked operation:
name the retained reference journey; declare workload size, concurrency and observation window;
define the metrics listed for checkpoint 7; specify raw result/provenance fields, sampling and
failure reporting; identify disposable resources and costs; leave unmeasured values explicitly
unset. Such a specification prepares execution, but proves no performance or availability target.

## Verification, external prerequisites and next independent deliverables

`pnpm check` covers the local quality/build/unit path, not all service-backed acceptance jobs.
Current CI defines 13 independent jobs, including PostgreSQL, S3, lifecycle, recovery, the retained
workflow contributor paths, policy worker and secret scanning. CodeQL is separate. Dependency
review is PR-only and normally skipped on push. Preserve each required result at its exact
source; component coverage is not stage completion.

The current task also has an execution restriction with unspecified operation-level scope.
That scope cannot be inferred from a successful unrelated check. Restricted work and dependent
acceptance remain blocked pending the supported review/access process; do not route around it.
The task-local handoff retains the exact notice. This document grants no execution permission.

External prerequisites still include the dedicated nonproduction App/repository for live CI
acceptance, permitted secure credential provisioning, and confirmation of reusable environment
publication/restoration when that is claimed. GitHub alert inventory access previously returned
403; dependency-audit success does not certify that every GitHub alert is closed.

The [reference-flow measurement and operator preparation protocol](reference-flow-measurement-and-operations.md)
now supplies the bounded measurement record, expected-state guidance, recovery ownership and short
terminology distinctions without duplicating executable runbooks. It is documentation only, not
measured results or acceptance. This independent preparation is finished; subsequent affected work
stops at the access and dependency blockers above rather than expanding into speculative documents.
