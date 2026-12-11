import type { ReleaseDecision } from "@proofstack/contracts";
import {
  type OwnedReleaseApprovalSubjectReaders,
  readOwnedReleaseApprovalSubject,
} from "./owned-release-approval-subject.js";
import { InvalidReleaseDecisionRecordError } from "./release-decision-record-validation.js";
import type { ReleaseDecisionVerificationBudget } from "./release-decision-verification-budget.js";

/** Verify evaluated findings at the retained decision cut. Unavailable findings remain historical. */
export async function verifyHistoricalReleaseDecisionEvaluations(
  record: Pick<ReleaseDecision, "scope" | "candidate" | "selection" | "decidedAt" | "policies">,
  readers: OwnedReleaseApprovalSubjectReaders,
  budget: ReleaseDecisionVerificationBudget,
): Promise<void> {
  budget.snapshot();
  for (const finding of record.policies) {
    if (finding.state === "unavailable") continue;
    try {
      const ruleId = finding.rules[0]?.ruleId;
      if (!ruleId) throw new InvalidReleaseDecisionRecordError();
      const owned = await readOwnedReleaseApprovalSubject({
        scope: record.scope,
        subject: {
          scope: record.scope,
          selection: record.selection,
          candidate: record.candidate,
          policy: finding.policy,
          request: finding.request,
          snapshot: finding.snapshot,
          evaluation: finding.evaluation,
          jobId: finding.job.jobId,
          ruleId,
        },
        capturedAt: record.decidedAt,
        readers,
        budget,
      });
      const original = owned.original.evaluation.rules;
      if (
        owned.original.expected.job.definitionSha256 !== finding.job.definitionSha256 ||
        original.length !== finding.rules.length ||
        original.some((rule, index) => {
          const retained = finding.rules[index];
          return (
            !retained ||
            rule.ruleId !== retained.ruleId ||
            rule.predicateKind !== retained.predicateKind ||
            rule.outcome !== retained.originalOutcome
          );
        })
      )
        throw new InvalidReleaseDecisionRecordError();
    } catch (cause) {
      budget.rejectSourceRead(cause);
    }
  }
}
