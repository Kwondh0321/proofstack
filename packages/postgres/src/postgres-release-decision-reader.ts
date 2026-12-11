import type { EvidenceScope, ReleaseDecisionReference } from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  type ReleaseDecisionVerificationBudget,
  readHistoricalReleaseDecision,
} from "@proofstack/core";
import type { PoolClient } from "pg";
import { readPostgresReleaseDecisionInputOnClient } from "./postgres-release-decision-input-repository.js";

/** Uses the caller's already-authorized transaction and bound scope for both owning reads. */
export async function readPostgresHistoricalReleaseDecisionOnClient(
  client: Pick<PoolClient, "query">,
  scope: EvidenceScope,
  reference: ReleaseDecisionReference,
  budget: ReleaseDecisionVerificationBudget,
) {
  return readHistoricalReleaseDecision({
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
}
