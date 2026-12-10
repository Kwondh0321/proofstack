# Reference-flow measurement and operator preparation

[English](reference-flow-measurement-and-operations.md) | [한국어](reference-flow-measurement-and-operations.ko.md)

Status: planning protocol, 2026-10-27. No measurements, tests, recovery actions or external
deliveries were performed for this document. It grants no execution permission. The task's
operation-level access restriction remains unresolved; do not execute affected work under this
protocol. Current product acceptance and failed/interrupted evidence are in the
[completion checklist](completion-checklist.md).

## Use the existing journey

The measurable starting journey is the existing
[authenticated policy-evaluation contributor flow](workflow-2-policy-evaluation-acceptance.md):
retained Workflow 1 evidence, exact candidate, a distinct active policy, explicit evaluation
request, sealed inputs, terminal result and restart/readback. Use its documented disposable
PostgreSQL/S3 path when execution is permitted. A memory quickstart cannot establish durable
restart or recovery behavior.

Do not duplicate its commands, fixtures, completion-file schema or cleanup procedure here. Follow
the [acceptance completion guide](workflow-acceptance-completion.md) for requested modes, verified
receipts, diagnostics and cleanup of only that invocation's resources. Preserve the original
withdrawn policy; the accepted journey uses a distinct active fixture. A repeated fixture command
against populated state is not evidence of idempotency unless that command documents it.

This journey ends at policy evaluation. A completed job or a satisfied rule is not approval,
release permission or deployment. Its approval prerequisite remains unresolved in the documented
flow. Normal/exception approval and decision acceptance remain C4 work; attestations, external
delivery and measured stage operations remain C5–7 work. No endpoint, continuous scheduler,
production key provider or live-provider behavior is supplied by this preparation document.

## Before any permitted measurement

Prepare one record with the following fields. This is a proposed observation record, not an API
contract, executable configuration or a claim that collection is already implemented.

| Field | Required content |
| --- | --- |
| Identity | Unique observation ID; exact commit and working-tree identity; relevant checks and their actual outcomes; start/end UTC and clock sources. |
| Journey | Existing documented path and requested modes; exact retained request/job/snapshot/result references; explicit synthetic/reference-provider labels. |
| Resources | Disposable service identities and versions, fixture scope, machine capacity, storage/object limits, authorized resource owner and cleanup responsibility. No credential values. |
| Workload | Predeclared request/data sizes, concurrency, duration, repetition count and warm/cold conditions. Leave values unset until selected; do not silently vary them between trials. |
| Method | Operation boundaries, units, denominator, sampling interval, missing-data treatment, clock provenance and any instrumentation still required. |
| Targets | Predeclared acceptance thresholds and resource/cost ceilings, or explicitly `not defined`. No production SLO is established here. |
| Evidence | Actual receipts/log references and hashes, raw observations, errors, exclusions with reasons and actual cleanup outcome. Keep secrets and classified content out of the report. |
| Outcome | `not measured` until executed; later distinguish pass, failure, interruption, skipped and unavailable observations. These are report labels, not new product states. |

Retain failed and interrupted trials. Do not select a favorable cut, discard failures, increase
budgets or retry until a target passes. Report sample counts with any summaries. Client elapsed
time and native event-time intervals are separate observations; do not subtract clocks on
different hosts without establishing their relationship. CI duration is not service latency or RTO.

## Metric definitions to prepare

The [Workflow 2 entry audit](workflow-2-entry-audit.md) requires these operational measurements.
The methods below prepare collection; no values or supported metrics endpoint are asserted.

| Metric | Proposed observation | Availability/dependency |
| --- | --- | --- |
| Completion and latency | Count requested, admitted and terminal jobs separately; record declared enqueue-to-terminal boundaries and elapsed-time units, including timeout/failure outcomes. | Existing C3 receipts/history/readback are documented sources; a measurement collector and results are not established here. |
| Queue and staleness | Define queue-depth samples and enqueue-to-first-claim delay; declare what object is aging, its timestamp and the staleness threshold. | Queue sampling/instrumentation is not established. A one-job history is not a global queue inventory. |
| Availability | Successful responses to a predeclared set of valid operations divided by all attempted operations in its window; classify denials and injected failures separately. | Requires a declared operation set, collection method and observed results. Correct denial is not automatically an outage. |
| Delivery | Attempt count, observed provider response, receipt identity and declared dispatch-to-observation duration. | Unavailable until the relevant C6 adapter and authorized provider exercise exist. No delivery receipt can be inferred from a policy result. |
| False-block and missed-block | Compare exact decisions/deliveries with an independently specified expected outcome; retain denominator and disagreements. | C4/C6 and an agreed oracle are prerequisites. Rule outcomes alone do not establish these rates. |
| Exceptions | Count exact scoped declarations, dispositions and applicable lifecycle observations under a declared method. | C4 acceptance is open. No accepted exception-operations measurement is available. |
| Recovery | Record a declared recovery-start boundary through verified authoritative readback, with recovery-set identity and all validation outcomes. | Use only the existing coordinated procedure when permitted. Provider/deployment-specific recovery and RPO/RTO remain unestablished. |

If a required timestamp, observation or collector is unavailable, report it as unavailable, not
zero. Resource/fee observations require their own source and units; this document authorizes no
provider spending. Performance results from synthetic fixtures do not establish production scale.

## Expected states and contributor action

These job labels are documented in the
[policy job recovery note](workflow-2-policy-job-recovery.md). That note preserves its historical
prerequisite status; use the [C3 completion audit](workflow-2-policy-evaluation-audit.md) for the
later checkpoint decision.

| Observed situation | Expected interpretation and action |
| --- | --- |
| Missing access, resources or required observation | Mark the measurement blocked/unavailable. Preserve the exact failure. Do not substitute credentials, a different target or a claimed success. |
| `queued` | Accepted work is not complete. Retain the original request/job identity and observation time. |
| `acquiring`, `sealed`, `running` | Work or retained input exists, not a final policy result. Observe only through documented authorized reads. |
| `retry_ready` | Not success. Follow documented scheduler handling when permitted; preserve the original request, cut and finite retry/budget history. |
| `completed` | Verify the exact request, sealed pages, ordered rules, result and history as described by the contributor guide. Completion does not mean all rules are satisfied. |
| `failed`, `timed_out`, `budget_exhausted`, `cancelled` | Retain the actual terminal state and receipts. Do not relabel as success or create a replacement request to hide the outcome. |
| Rule `satisfied`, `violated`, `indeterminate`, `not_applicable` | Preserve the exact rule result. None is human approval; unknown evidence does not become satisfied. |
| Unexpected check failure or interrupted run | Keep the source identity and partial evidence. Separate an environment blocker from a repository defect; unrun checks stay unrun. |

The existing [worker executable](workflow-2-policy-worker-executable.md) consumes one already
enqueued job and exits. It is not a continuously polling deployment. A valid completion receipt
requires all requested contributor assertions, not just a zero child-process exit.

## Recovery ownership

| Owner | Responsibility and boundary |
| --- | --- |
| Contributor/run owner | Declare the permitted journey, fixture scope and requested modes; retain receipts and diagnostics; clean up only resources belonging to that invocation under the existing guide. |
| Identity/resource owner | Provide applicable authorization and secure configuration through the approved mechanism. A missing capability is not permission to borrow another identity. |
| Recovery operator | Own the coordinated database/object/key/configuration/audit recovery set, privileged recovery access and separate empty restore target. Follow the existing runbook rather than treating one database receipt as a complete backup. |
| Application maintainer | Diagnose confirmed defects and preserve failing evidence. Any affected implementation or validation remains subject to the current access restriction; this document does not reopen it. |
| Acceptance reviewer | Compare exact-source results with the entry/exit requirements and retained limits. Documentation, a signature or a green component alone cannot approve a stage. |

Use [coordinated backup and isolated recovery](../operations/backup-and-recovery.md) and the
policy-job recovery note for the implemented procedure. Restore validation must preserve original
sealed snapshots/results and confirm the documented epoch/lease behavior before treating work as
recovered. The runbook requires the complete coordinated set and an isolated target; this document
introduces no reset, deletion, migration or recovery command. A deployment must validate its own
providers and recovery method before claiming RPO/RTO.

## Terms and stopping point

Evidence retains observations with limits. Evaluation derives rule outcomes for exact inputs.
Approval is an attributable scoped review, not an evaluation rewrite. A decision is a separately
authorized disposition. An attestation binds an exact decision under bounded trust. A delivery
receipt records an attempt or observed external outcome. The latter approval/decision/attestation/
delivery capabilities remain subject to their open checkpoints; they are not enabled by this guide.

Preparation stops at the genuine prerequisites recorded in the completion checklist: restriction
scope/access review; the unresolved C4 component and dependent acceptance; the dedicated C6
nonproduction resources and permitted secure setup; and later stage entry/measurement criteria.
No additional speculative documentation or execution is needed to complete this bounded preparation.
