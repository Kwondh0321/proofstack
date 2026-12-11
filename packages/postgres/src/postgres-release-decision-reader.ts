import type { EvidenceScope, ReleaseDecisionReference } from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  type ReleaseDecisionVerificationBudget,
  readHistoricalReleaseDecision,
  verifyHistoricalReleaseDecisionEvaluations,
} from "@proofstack/core";
import type { PoolClient } from "pg";
import { readPostgresPolicyEvaluationJobForRequestOnClient } from "./postgres-policy-evaluation-job-readers.js";
import { readPostgresPolicyEvaluationResultOnClient } from "./postgres-policy-result-readers.js";
import {
  readPostgresPolicySnapshotOnClient,
  readPostgresPolicySnapshotPageOnClient,
} from "./postgres-policy-snapshot-readers.js";
import { readPostgresReleaseDecisionInputOnClient } from "./postgres-release-decision-input-repository.js";

/** Uses the caller's already-authorized transaction for original inputs and evaluation evidence. */
export async function readPostgresHistoricalReleaseDecisionOnClient(
  client: Pick<PoolClient, "query">,
  scope: EvidenceScope,
  reference: ReleaseDecisionReference,
  budget: ReleaseDecisionVerificationBudget,
) {
  const record = await readHistoricalReleaseDecision({
    scope,
    reference,
    budget,
    readers: {
      async findReleaseDecision(expected, identity) {
        const { rows } = await client.query<{ record: unknown }>(
          `SELECT record FROM public.proofstack_release_decisions
           WHERE tenant_id=$1 AND project_id=$2 AND environment_id=$3 AND decision_id=$4`,
          [expected.tenantId, expected.projectId, expected.environmentId, identity.decisionId],
        );
        if (rows.length === 0) return null;
        if (rows.length !== 1 || !rows[0]?.record) throw new InvalidReleaseDecisionRecordError();
        return rows[0].record;
      },
      findReleaseDecisionInput: (expected, id, meter) =>
        readPostgresReleaseDecisionInputOnClient(client, expected, id, meter),
    },
  });
  if (record) {
    await verifyHistoricalReleaseDecisionEvaluations(
      record,
      {
        findJobForRequest: (expected, request) =>
          readPostgresPolicyEvaluationJobForRequestOnClient(client, expected, request),
        findSnapshot: (expected) => readPostgresPolicySnapshotOnClient(client, expected),
        readSnapshotPage: (expected, index) =>
          readPostgresPolicySnapshotPageOnClient(client, expected, index),
        findResult: (expected, jobId, pageSet) =>
          readPostgresPolicyEvaluationResultOnClient(client, expected, jobId, pageSet),
      },
      budget,
    );
  }
  return record;
}
