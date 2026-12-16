import { isDeepStrictEqual } from "node:util";
import type {
  ReleaseApprovalSubject,
  ReleaseDecisionControlObservation,
} from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  releaseApprovalReference,
  resolveCapturedRuleExceptionQuorum,
} from "@proofstack/core";
import { readGuardedReleaseDecisionPolicyCutOnClient } from "./postgres-release-decision-policy-cut.js";

type QuorumInput = Parameters<typeof resolveCapturedRuleExceptionQuorum>[0];

/** Resolve scoped rule exceptions from the sources held by the current decision transaction. */
export async function readReleaseDecisionExceptionQuorumsOnClient(
  ...args: Parameters<typeof readGuardedReleaseDecisionPolicyCutOnClient>
) {
  const cut = await readGuardedReleaseDecisionPolicyCutOnClient(...args);
  const { budget } = args[1];
  try {
    const exceptionQuorums: {
      subject: ReleaseApprovalSubject;
      quorum: ReturnType<typeof resolveCapturedRuleExceptionQuorum>;
    }[] = [];
    if (cut.selectionState !== "current") return { ...cut, exceptionQuorums };

    const selected = new Map(
      cut.graph.selection.policies.map((row) => [row.policy.policyVersionId, row]),
    );
    const policies = new Map(cut.policySources.map((row) => [row.reference.policyVersionId, row]));
    const evaluations = new Map(
      cut.originalEvidence.map((row) => [row.actors.original.evaluation.evaluationId, row]),
    );
    const identities = new Map(
      cut.exceptionReviewerSources.map((row) => [row.credential.reference.credentialId, row]),
    );
    const reviewers = new Map(
      cut.reviewerCensuses.map((row) => [row.reviewerPrincipalId, row.census]),
    );
    const controlsByApproval = new Map<string, ReleaseDecisionControlObservation[]>();
    for (const control of cut.controls) {
      const id = control.approval.approvalId;
      const controls = controlsByApproval.get(id);
      if (controls) controls.push(control);
      else controlsByApproval.set(id, [control]);
    }

    for (const { subject, exceptions } of cut.approvals) {
      const evidence = evaluations.get(subject.evaluation.evaluationId);
      if (!evidence || !isDeepStrictEqual(evidence.actors.original.evaluation, subject.evaluation))
        throw new InvalidReleaseDecisionRecordError();
      const version = subject.policy.policyVersionId;
      const selection = selected.get(version);
      const policy = policies.get(version);
      if (
        !selection ||
        !policy ||
        !isDeepStrictEqual(selection.policy, subject.policy) ||
        !isDeepStrictEqual(policy.reference, subject.policy) ||
        !isDeepStrictEqual(evidence.actors.policy.reference, subject.policy)
      )
        throw new InvalidReleaseDecisionRecordError();
      const rule = policy.policy?.rules.find(({ ruleId }) => ruleId === subject.ruleId);
      const outcome = evidence.evaluation.rules.find(({ ruleId }) => ruleId === subject.ruleId);
      const requirement = selection.exceptionRequirement;
      const { prerequisites } = evidence;
      if (
        !requirement ||
        policy.state !== "current" ||
        evidence.epochState !== "current" ||
        !rule ||
        rule.nonWaivable ||
        rule.predicate.kind === "approval_required" ||
        outcome?.outcome !== "violated" ||
        prerequisites.originalPolicyState !== "active" ||
        prerequisites.candidateAuthority !== "qualified" ||
        prerequisites.applicability !== "match"
      )
        continue;

      const actors: QuorumInput["actors"][number][] = [];
      const controls: ReleaseDecisionControlObservation[] = [];
      for (const record of exceptions.records) {
        controls.push(...(controlsByApproval.get(record.approvalId) ?? []));
        const identity = identities.get(record.reviewer.credentialId);
        const census = reviewers.get(record.reviewer.principalId);
        if (!identity?.grant || !census?.root) continue;
        actors.push({
          approval: releaseApprovalReference(record),
          identity: identity.grant.reference,
          grant: identity.grant,
          credential: identity.credential,
          authorityCensus: {
            state: "complete",
            records: census.records,
            lifecycle: census.lifecycle,
          },
        });
      }
      const quorum = resolveCapturedRuleExceptionQuorum({
        subject,
        context: {
          purpose: "rule_exception",
          requirement,
          candidateAuthorPrincipalId: evidence.actors.candidate.authorPrincipalId,
          policyAuthorPrincipalId: evidence.actors.policy.authorPrincipalId,
          evaluatorPrincipalIds:
            evidence.actors.evaluationActorState === "complete"
              ? evidence.actors.evaluatorPrincipalIds
              : null,
        },
        census: { state: "complete", ...exceptions },
        actors,
        controls,
        capturedAt: cut.capturedAt,
        budget,
      });
      exceptionQuorums.push({ subject, quorum });
    }
    return { ...cut, exceptionQuorums };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
