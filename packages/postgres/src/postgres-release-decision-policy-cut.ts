import { isDeepStrictEqual } from "node:util";
import {
  PolicyEvaluationTimeSchema,
  policyEvaluationTimestampOrderKey,
  type ReleasePolicy,
  type ReleasePolicyLifecycleEvent,
  type ReleasePolicyReference,
} from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  releasePolicyReference,
  resolveCapturedReleaseSelectionCensus,
} from "@proofstack/core";
import { readReleaseExceptionControlObservationsOnClient } from "./postgres-release-exception-control-content.js";
import { readReleaseExceptionReviewerSourcesOnClient } from "./postgres-release-exception-reviewer-sources.js";
import {
  listPostgresReleasePolicyLifecycleEventsOnClient,
  readPostgresReleasePolicyOnClient,
} from "./postgres-release-policy-repository.js";

interface HeldPolicySource {
  readonly reference: ReleasePolicyReference;
  readonly policy: ReleasePolicy | null;
  readonly terminal: ReleasePolicyLifecycleEvent | null;
  readonly successor: ReleasePolicy | null;
}

/** Resolve current policy and installation selection at a native cut after the source guards.
 * Reviewer eligibility and the atomic decision write remain part of the final publisher.
 */
export async function readGuardedReleaseDecisionPolicyCutOnClient(
  ...[client, options, capture]: Parameters<typeof readReleaseExceptionControlObservationsOnClient>
) {
  const admitted = await readReleaseExceptionControlObservationsOnClient(client, options, capture);
  const { scope, graph, receipt, selectionSource } = admitted;
  const { budget } = options;
  try {
    const versionIds = graph.policies.map(({ policyVersionId }) => policyVersionId).sort();
    for (const policyVersionId of versionIds) {
      const { rows } = await client.query<{ acquired: unknown }>(
        "SELECT public.proofstack_try_lock_policy_evaluation_source('release_policy',$1) AS acquired",
        [policyVersionId],
      );
      budget.observe(rows);
      if (rows.length !== 1 || rows[0]?.acquired !== true)
        throw new InvalidReleaseDecisionRecordError();
    }
    const sources: HeldPolicySource[] = [];
    for (const original of graph.policies) {
      const reference = releasePolicyReference(original);
      const policy = await readPostgresReleasePolicyOnClient(
        client,
        scope,
        reference.policyVersionId,
      );
      budget.observe(policy);
      if (policy && !isDeepStrictEqual(policy, original))
        throw new InvalidReleaseDecisionRecordError();
      const history = await listPostgresReleasePolicyLifecycleEventsOnClient(
        client,
        scope,
        reference.policyVersionId,
      );
      budget.observe(history, "metadata", Math.max(1, history.length));
      const terminal = history[0] ?? null;
      if (
        history.length > 1 ||
        (terminal &&
          (!policy ||
            !isDeepStrictEqual(terminal.scope, scope) ||
            !isDeepStrictEqual(terminal.policy, reference) ||
            policyEvaluationTimestampOrderKey(terminal.occurredAt) <
              policyEvaluationTimestampOrderKey(policy.publishedAt)))
      )
        throw new InvalidReleaseDecisionRecordError();
      let successor: ReleasePolicy | null = null;
      if (terminal?.kind === "superseded") {
        successor = await readPostgresReleasePolicyOnClient(
          client,
          scope,
          terminal.successor.policyVersionId,
        );
        budget.observe(successor);
        if (
          !successor ||
          !isDeepStrictEqual(releasePolicyReference(successor), terminal.successor) ||
          !isDeepStrictEqual(successor.scope, scope) ||
          !isDeepStrictEqual(successor.predecessor, reference) ||
          policyEvaluationTimestampOrderKey(successor.publishedAt) >
            policyEvaluationTimestampOrderKey(terminal.occurredAt)
        )
          throw new InvalidReleaseDecisionRecordError();
      }
      sources.push({ reference, policy, terminal, successor });
    }
    const exceptionReviewerSources = await readReleaseExceptionReviewerSourcesOnClient(
      client,
      scope,
      admitted.approvals.flatMap(({ exceptions }) =>
        exceptions.records.map(({ reviewer }) => reviewer),
      ),
      budget,
    );
    const { rows } = await client.query<{ captured_at: unknown; recovery_epoch: unknown }>(
      `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS captured_at,
         public.proofstack_current_replay_recovery_epoch()::text AS recovery_epoch`,
    );
    budget.observe(rows);
    if (rows.length !== 1) throw new InvalidReleaseDecisionRecordError();
    const capturedAt = PolicyEvaluationTimeSchema.parse(rows[0]?.captured_at);
    const epochText = rows[0]?.recovery_epoch;
    if (typeof epochText !== "string" || !/^(0|[1-9][0-9]{0,15})$/.test(epochText))
      throw new InvalidReleaseDecisionRecordError();
    const recoveryEpoch = Number(epochText);
    if (!Number.isSafeInteger(recoveryEpoch)) throw new InvalidReleaseDecisionRecordError();
    const cut = policyEvaluationTimestampOrderKey(capturedAt);
    if (
      cut < policyEvaluationTimestampOrderKey(admitted.capturedAt) ||
      cut >= policyEvaluationTimestampOrderKey(admitted.credentialExpiresAt) ||
      cut >= policyEvaluationTimestampOrderKey(graph.request.expiresAt)
    )
      throw new InvalidReleaseDecisionRecordError();
    const selection = resolveCapturedReleaseSelectionCensus({
      scope,
      reference: graph.request.selection,
      capturedAt,
      census: selectionSource,
      budget,
    });
    const active = selection.active[0];
    if (
      selection.active.length !== 1 ||
      !active?.authorizedPublisherPrincipalIds.includes(receipt.principalId) ||
      !isDeepStrictEqual(active.candidateTarget, graph.candidate.target)
    )
      throw new InvalidReleaseDecisionRecordError();
    const policySources = sources.map((source) => {
      const { policy, terminal } = source;
      if (terminal && policyEvaluationTimestampOrderKey(terminal.occurredAt) > cut)
        throw new InvalidReleaseDecisionRecordError();
      if (!policy || policyEvaluationTimestampOrderKey(policy.publishedAt) > cut)
        return { ...source, state: "unavailable" as const };
      if (terminal) return { ...source, state: terminal.kind };
      const state =
        policyEvaluationTimestampOrderKey(policy.expiresAt) <= cut ? "expired" : "current";
      return { ...source, state };
    });
    const originalEvidence = admitted.originalEvidence.map((evidence) => {
      const epoch = evidence.evaluation.recoveryEpoch;
      if (epoch > recoveryEpoch) throw new InvalidReleaseDecisionRecordError();
      return {
        ...evidence,
        epochState: epoch === recoveryEpoch ? ("current" as const) : ("stale" as const),
      };
    });
    return {
      ...admitted,
      capturedAt,
      recoveryEpoch,
      selectionState: selection.state,
      policySources,
      originalEvidence,
      exceptionReviewerSources,
    };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
