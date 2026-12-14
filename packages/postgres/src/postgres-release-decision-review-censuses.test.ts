import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { readGuardedReleaseDecisionReviewCensusesOnClient } from "./postgres-release-decision-review-censuses.js";

const readers = vi.hoisted(() => ({ publisher: vi.fn(), approvals: vi.fn(), reviewer: vi.fn() }));

vi.mock("./postgres-release-decision-independent-publisher.js", () => ({
  readIndependentReleaseDecisionPublisherOnClient: readers.publisher,
}));
vi.mock("./postgres-release-approval-repository.js", () => ({
  readPostgresReleaseApprovalSubjectOnClient: readers.approvals,
}));
vi.mock("./postgres-release-reviewer-authority-repository.js", () => ({
  readPostgresReleaseReviewerTargetOnClient: readers.reviewer,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const target = { installationId: "install_one", gateTargetId: "target_one" };
const selection = { ...target, selectionVersionId: "selection_one" };
const candidate = { candidateVersionId: "candidate_one" };
const policy = {
  policyId: "policy_one",
  policyVersionId: "version_one",
  definitionSha256: "a".repeat(64),
};
const original = {
  request: { evaluationRequestId: "request_one" },
  snapshot: { snapshotId: "snapshot_one" },
  evaluation: { evaluationId: "evaluation_one" },
  jobId: "job_one",
};

function start(rows: readonly unknown[] = [{ approvals_held: true, reviewers_held: true }]) {
  const query = vi.fn().mockResolvedValue({ rows });
  const client = { query } as unknown as PoolClient;
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 20,
    maxAcquisitionRecordBytes: 8192,
    maxApprovalRecords: 10,
  });
  const options = { budget } as Parameters<
    typeof readGuardedReleaseDecisionReviewCensusesOnClient
  >[1];
  return {
    client,
    query,
    budget,
    result: readGuardedReleaseDecisionReviewCensusesOnClient(client, options),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  readers.publisher.mockResolvedValue({
    scope,
    graph: {
      request: { selection, candidate },
      policies: [{ ...policy, rules: [{ ruleId: "rule_one" }, { ruleId: "rule_two" }] }],
    },
    originalActors: [{ original, policy: { reference: policy } }],
  });
  readers.approvals.mockResolvedValue({
    records: [{ reviewer: { principalId: "reviewer_one" } }],
    revocations: [],
  });
  readers.reviewer.mockResolvedValue({ root: null, records: [], lifecycle: [] });
});

it("reads both kinds for every exact planned rule and retains each reviewer root once", async () => {
  const { result, query, client, budget } = start();
  await expect(result).resolves.toMatchObject({
    approvals: [{ subject: { ruleId: "rule_one" } }, { subject: { ruleId: "rule_two" } }],
    reviewerCensuses: [{ reviewerPrincipalId: "reviewer_one", census: { root: null } }],
  });
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("proofstack_try_lock_release_reviewer"),
    [scope],
  );
  expect(readers.approvals.mock.calls).toEqual(
    ["rule_one", "rule_two"].flatMap((ruleId) =>
      ["normal_approval", "rule_exception"].map((kind) => [
        client,
        scope,
        kind,
        { ...original, scope, selection, candidate, policy, ruleId },
        budget,
      ]),
    ),
  );
  expect(readers.reviewer.mock.calls).toEqual([
    [client, scope, { ...target, reviewerPrincipalId: "reviewer_one" }, budget],
  ]);
});

it("queries neither inventory when a native guard was not acquired", async () => {
  const { result, budget } = start([{ approvals_held: true, reviewers_held: false }]);
  await expect(result).rejects.toMatchObject({ reason: "source_read_failed" });
  expect(readers.approvals).not.toHaveBeenCalled();
  expect(readers.reviewer).not.toHaveBeenCalled();
  expect(() => budget.snapshot()).toThrow();
});
