import { isDeepStrictEqual } from "node:util";
import {
  type EvidenceScope,
  PolicyEvaluationTimeSchema,
  policyEvaluationTimestampOrderKey,
  type ReleaseDecisionInputReference,
  ReleaseDecisionInputReferenceSchema,
} from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  ReleaseDecisionVerificationBudget,
  resolveCapturedReleaseSelectionCensus,
} from "@proofstack/core";
import {
  type ReleaseMutationAuthentication,
  readReleaseMutationAuthentication,
} from "@proofstack/identity";
import type { PoolClient } from "pg";
import { readPostgresReleaseDecisionInputOnClient } from "./postgres-release-decision-input-repository.js";
import { recheckPostgresReleaseOidcMutationOnClient } from "./postgres-release-oidc-mutation.js";
import { readPostgresReleaseSelectionTargetOnClient } from "./postgres-release-policy-selection-repository.js";
import { recheckPostgresReleaseServicePublisherOnClient } from "./postgres-release-service-credentials.js";

/** Hold identity, input and target sources on the caller's transaction. Publication requires further guards. */
export async function readGuardedReleaseDecisionPublisherSourcesOnClient(
  client: Pick<PoolClient, "query">,
  options: {
    readonly scope: EvidenceScope;
    readonly requestId: string;
    readonly authentication: ReleaseMutationAuthentication;
    readonly input: ReleaseDecisionInputReference;
    readonly budget: ReleaseDecisionVerificationBudget;
  },
) {
  const operation = "publish_decision" as const;
  const { authentication, budget, requestId } = options;
  const auth = readReleaseMutationAuthentication(authentication, {
    scope: options.scope,
    requestId,
    operation,
  });
  if (!(budget instanceof ReleaseDecisionVerificationBudget))
    throw new InvalidReleaseDecisionRecordError();
  const { scope, receipt } = auth;
  const context = { authentication, scope, requestId, budget };
  try {
    const identity =
      receipt.principalType === "service"
        ? await recheckPostgresReleaseServicePublisherOnClient(client, context)
        : await recheckPostgresReleaseOidcMutationOnClient(client, { ...context, operation });
    const expiresAt =
      "credentialLimit" in identity ? identity.credentialLimit : identity.credentialExpiresAt;
    const input = ReleaseDecisionInputReferenceSchema.parse(options.input);
    const { rows: locks } = await client.query<{ input_held: boolean; selection_held: boolean }>(
      `SELECT public.proofstack_try_lock_release_decision_input($1::jsonb) AS input_held,
         public.proofstack_try_lock_release_selection($1::jsonb) AS selection_held`,
      [scope],
    );
    budget.observe(locks);
    if (locks.length !== 1 || locks[0]?.input_held !== true || locks[0].selection_held !== true)
      throw new InvalidReleaseDecisionRecordError();
    const graph = await readPostgresReleaseDecisionInputOnClient(
      client,
      scope,
      input.decisionInputRequestId,
      budget,
    );
    if (!graph || graph.request.definitionSha256 !== input.definitionSha256)
      throw new InvalidReleaseDecisionRecordError();
    const target = await readPostgresReleaseSelectionTargetOnClient(
      client,
      scope,
      {
        installationId: graph.request.selection.installationId,
        gateTargetId: graph.request.selection.gateTargetId,
      },
      budget,
    );
    const { rows } = await client.query<{ captured_at: unknown }>(
      `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS captured_at`,
    );
    budget.observe(rows);
    if (rows.length !== 1) throw new InvalidReleaseDecisionRecordError();
    const capturedAt = PolicyEvaluationTimeSchema.parse(rows[0]?.captured_at);
    const cut = policyEvaluationTimestampOrderKey(capturedAt);
    if (
      cut < policyEvaluationTimestampOrderKey(identity.capturedAt) ||
      cut >= policyEvaluationTimestampOrderKey(expiresAt) ||
      cut < policyEvaluationTimestampOrderKey(graph.request.createdAt) ||
      cut >= policyEvaluationTimestampOrderKey(graph.request.expiresAt)
    )
      throw new InvalidReleaseDecisionRecordError();
    const selectionSource = {
      state: target.root ? ("complete" as const) : ("unavailable" as const),
      records: target.records,
      lifecycle: target.lifecycle,
    };
    const census = resolveCapturedReleaseSelectionCensus({
      scope,
      reference: graph.request.selection,
      capturedAt,
      budget,
      census: selectionSource,
    });
    const active = census.active[0];
    if (
      census.active.length !== 1 ||
      !active?.authorizedPublisherPrincipalIds.includes(receipt.principalId) ||
      !isDeepStrictEqual(active.candidateTarget, graph.candidate.target) ||
      graph.candidate.createdByPrincipalId === receipt.principalId ||
      graph.policies.some((policy) => policy.publishedByPrincipalId === receipt.principalId)
    )
      throw new InvalidReleaseDecisionRecordError();
    return {
      scope,
      receipt,
      graph,
      selectionSource,
      selectionState: census.state,
      capturedAt,
      credentialExpiresAt: expiresAt,
      publisherArtifactCapabilities: ("credentialLimit" in identity
        ? identity.grant.capabilities
        : identity.grant.record.capabilities
      ).filter(
        (capability) => capability === "artifact:read" || capability === "artifact:read:restricted",
      ),
    };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
