import type { ReleaseApprovalSubject } from "@proofstack/contracts";
import { InvalidReleaseDecisionRecordError } from "@proofstack/core";
import type { PoolClient } from "pg";
import { readPostgresReleaseApprovalSubjectOnClient } from "./postgres-release-approval-repository.js";
import { readIndependentReleaseDecisionPublisherOnClient } from "./postgres-release-decision-independent-publisher.js";
import { readPostgresReleaseReviewerTargetOnClient } from "./postgres-release-reviewer-authority-repository.js";

type ApprovalCensus = Awaited<ReturnType<typeof readPostgresReleaseApprovalSubjectOnClient>>;
type ReviewerCensus = Awaited<ReturnType<typeof readPostgresReleaseReviewerTargetOnClient>>;

/** Acquire complete approval and reviewer inventories for the owning original rule subjects.
 * The caller retains the transaction. Current grants, control evidence and final authority must
 * still be resolved on that transaction before a decision can be written.
 */
export async function readGuardedReleaseDecisionReviewCensusesOnClient(
  client: PoolClient,
  options: Parameters<typeof readIndependentReleaseDecisionPublisherOnClient>[1],
) {
  const admitted = await readIndependentReleaseDecisionPublisherOnClient(client, options);
  const { scope, graph, originalActors } = admitted;
  const { budget } = options;
  try {
    budget.snapshot();
    const { rows } = await client.query<{ approvals_held: unknown; reviewers_held: unknown }>(
      `SELECT public.proofstack_try_lock_release_approval($1::jsonb) AS approvals_held,
         public.proofstack_try_lock_release_reviewer($1::jsonb) AS reviewers_held`,
      [scope],
    );
    budget.observe(rows);
    if (rows.length !== 1 || rows[0]?.approvals_held !== true || rows[0]?.reviewers_held !== true)
      throw new InvalidReleaseDecisionRecordError();

    const approvals: {
      subject: ReleaseApprovalSubject;
      normal: ApprovalCensus;
      exceptions: ApprovalCensus;
    }[] = [];
    const reviewers = new Set<string>();
    const policies = new Map(graph.policies.map((policy) => [policy.policyVersionId, policy]));
    for (const { original, policy } of originalActors) {
      const record = policies.get(policy.reference.policyVersionId);
      if (
        !record ||
        record.policyId !== policy.reference.policyId ||
        record.definitionSha256 !== policy.reference.definitionSha256
      )
        throw new InvalidReleaseDecisionRecordError();
      for (const { ruleId } of record.rules) {
        const subject = {
          scope,
          selection: graph.request.selection,
          candidate: graph.request.candidate,
          policy: policy.reference,
          request: original.request,
          snapshot: original.snapshot,
          evaluation: original.evaluation,
          jobId: original.jobId,
          ruleId,
        };
        const normal = await readPostgresReleaseApprovalSubjectOnClient(
          client,
          scope,
          "normal_approval",
          subject,
          budget,
        );
        const exceptions = await readPostgresReleaseApprovalSubjectOnClient(
          client,
          scope,
          "rule_exception",
          subject,
          budget,
        );
        for (const census of [normal, exceptions]) {
          for (const row of census.records) reviewers.add(row.reviewer.principalId);
          for (const row of census.revocations) reviewers.add(row.reviewer.principalId);
        }
        approvals.push({ subject, normal, exceptions });
      }
    }

    const { installationId, gateTargetId } = graph.request.selection;
    const reviewerCensuses: { reviewerPrincipalId: string; census: ReviewerCensus }[] = [];
    for (const reviewerPrincipalId of [...reviewers].sort()) {
      const census = await readPostgresReleaseReviewerTargetOnClient(
        client,
        scope,
        { installationId, gateTargetId, reviewerPrincipalId },
        budget,
      );
      reviewerCensuses.push({ reviewerPrincipalId, census });
    }
    return { ...admitted, approvals, reviewerCensuses };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
