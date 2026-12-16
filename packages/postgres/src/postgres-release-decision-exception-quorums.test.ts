import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { readReleaseDecisionExceptionQuorumsOnClient } from "./postgres-release-decision-exception-quorums.js";

const ports = vi.hoisted(() => ({ cut: vi.fn(), quorum: vi.fn() }));
vi.mock("@proofstack/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@proofstack/core")>()),
  resolveCapturedRuleExceptionQuorum: ports.quorum,
}));
vi.mock("./postgres-release-decision-policy-cut.js", () => ({
  readGuardedReleaseDecisionPolicyCutOnClient: ports.cut,
}));

const policy = {
  policyId: "policy_one",
  policyVersionId: "version_one",
  definitionSha256: "a".repeat(64),
};
const evaluation = { evaluationId: "evaluation_one", definitionSha256: "b".repeat(64) };
const subject = { policy, evaluation, ruleId: "rule_one" };
const approval = { approvalId: "approval_one", definitionSha256: "c".repeat(64) };
const record = {
  ...approval,
  reviewer: { principalId: "reviewer_one", credentialId: "session_one" },
};
const credential = { reference: { credentialId: "session_one" } };
const grant = { reference: { bindingId: "binding_one" } };
const census = { root: {}, records: [], lifecycle: [] };
const control = { approval, controlIndex: 0 };
const unrelated = { approval: { approvalId: "approval_other" }, controlIndex: 0 };
const requirement = { excludeCandidateAuthor: true };
const at = "2026-12-16T00:00:00.000Z";

function fixture() {
  return {
    capturedAt: at,
    selectionState: "current",
    graph: { selection: { policies: [{ policy, exceptionRequirement: requirement }] } },
    policySources: [
      {
        reference: policy,
        state: "current",
        policy: {
          rules: [
            { ruleId: subject.ruleId, predicate: { kind: "comparison" }, nonWaivable: false },
          ],
        },
      },
    ],
    originalEvidence: [
      {
        actors: {
          original: { evaluation },
          candidate: { authorPrincipalId: "candidate_author" },
          policy: { reference: policy, authorPrincipalId: "policy_author" },
          evaluationActorState: "complete",
          evaluatorPrincipalIds: ["evaluator_one"],
        },
        prerequisites: {
          originalPolicyState: "active",
          candidateAuthority: "qualified",
          applicability: "match",
        },
        epochState: "current",
        evaluation: { rules: [{ ruleId: subject.ruleId, outcome: "violated" }] },
      },
    ],
    exceptionReviewerSources: [{ credential, grant }],
    reviewerCensuses: [{ reviewerPrincipalId: "reviewer_one", census }],
    controls: [control, unrelated],
    approvals: [{ subject, exceptions: { records: [record], revocations: [] } }],
  };
}

function run() {
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 40,
    maxAcquisitionRecordBytes: 16384,
    maxApprovalRecords: 8,
  });
  type Args = Parameters<typeof readReleaseDecisionExceptionQuorumsOnClient>;
  const client = { query: vi.fn() } as unknown as PoolClient;
  return {
    budget,
    result: readReleaseDecisionExceptionQuorumsOnClient(
      client,
      { budget } as Args[1],
      {} as Args[2],
    ),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.cut.mockResolvedValue(fixture());
  ports.quorum.mockReturnValue({ state: "insufficient" });
});

it("joins the original waived rule to its explicit requirement, guarded reviewer and own controls", async () => {
  const { budget, result } = run();
  await expect(result).resolves.toMatchObject({
    exceptionQuorums: [{ subject, quorum: { state: "insufficient" } }],
  });
  expect(ports.quorum).toHaveBeenCalledExactlyOnceWith({
    subject,
    capturedAt: at,
    budget,
    census: { state: "complete", records: [record], revocations: [] },
    context: {
      purpose: "rule_exception",
      requirement,
      candidateAuthorPrincipalId: "candidate_author",
      policyAuthorPrincipalId: "policy_author",
      evaluatorPrincipalIds: ["evaluator_one"],
    },
    actors: [
      {
        approval,
        credential,
        grant,
        identity: grant.reference,
        authorityCensus: { state: "complete", records: [], lifecycle: [] },
      },
    ],
    controls: [control],
  });
});

it.each(["stale", "non-waivable", "indeterminate", "withdrawn"])(
  "skips %s evidence before quorum evaluation",
  async (reason) => {
    const cut = fixture();
    const evidence = cut.originalEvidence[0];
    const source = cut.policySources[0];
    const rule = source?.policy.rules[0];
    const result = evidence?.evaluation.rules[0];
    if (!evidence || !source || !rule || !result) throw new Error("Missing fixture rule");
    if (reason === "stale") evidence.epochState = "stale";
    if (reason === "non-waivable") rule.nonWaivable = true;
    if (reason === "indeterminate") result.outcome = "indeterminate";
    if (reason === "withdrawn") source.state = "withdrawn";
    ports.cut.mockResolvedValue(cut);
    await expect(run().result).resolves.toMatchObject({ exceptionQuorums: [] });
    expect(ports.quorum).not.toHaveBeenCalled();
  },
);
