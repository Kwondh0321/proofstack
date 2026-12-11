import { describe, expect, it, vi } from "vitest";
import { ownedPolicyEvaluationFixture } from "../testing/owned-policy-evaluation-fixture.js";
import { releasePolicySelectionRepositoryFixture } from "../testing/release-policy-selection-repository-fixtures.js";
import { verifyHistoricalReleaseDecisionEvaluations } from "./historical-release-decision-evaluations.js";
import { releasePolicySelectionReference } from "./release-authority-record-validation.js";

async function fixture() {
  const original = await ownedPolicyEvaluationFixture();
  const { jobGraph, evaluation, snapshot, pageSet, budget } = original;
  const { job } = jobGraph;
  if (!job.snapshot || !job.result) throw new Error("Expected a completed original job");
  const finding = {
    state: "evaluated" as const,
    policy: jobGraph.request.policy,
    request: job.request,
    job: original.expected.job,
    snapshot: job.snapshot,
    evaluation: job.result,
    mode: "mandatory" as const,
    ruleCount: evaluation.ruleCount,
    rules: evaluation.rules.map((rule, ruleIndex) => ({
      ruleIndex,
      ruleId: rule.ruleId,
      predicateKind: rule.predicateKind,
      originalOutcome: rule.outcome,
      nonWaivable: false,
      status: "unresolved" as const,
      reason: "evidence_indeterminate" as const,
      supportingApprovals: [],
    })),
  };
  const record = {
    scope: original.expected.scope,
    candidate: jobGraph.request.candidate,
    selection: releasePolicySelectionReference(
      releasePolicySelectionRepositoryFixture("historical_evaluations").original,
    ),
    decidedAt: original.capturedAt,
    policies: [finding],
  };
  const readers = {
    findJobForRequest: vi.fn(async () => jobGraph),
    findSnapshot: vi.fn(async () => snapshot),
    readSnapshotPage: vi.fn(
      async (_expected: unknown, index: number) => pageSet.pages[index] ?? null,
    ),
    findResult: vi.fn(async () => evaluation),
  };
  return { record, finding, readers, budget };
}

describe("historical decision evaluation evidence", () => {
  it("recomputes an evaluated policy once and compares its complete original outcomes", async () => {
    const { record, finding, readers, budget } = await fixture();
    await verifyHistoricalReleaseDecisionEvaluations(record, readers, budget);
    expect(readers.findJobForRequest).toHaveBeenCalledExactlyOnceWith(
      record.scope,
      finding.request,
    );
    expect(readers.findResult).toHaveBeenCalledTimes(1);
  });

  it("rejects a substituted original outcome and taints the acquisition budget", async () => {
    const { record, finding, readers, budget } = await fixture();
    const rule = finding.rules.at(-1);
    if (!rule) throw new Error("Missing original rule");
    rule.originalOutcome = rule.originalOutcome === "violated" ? "satisfied" : "violated";
    await expect(
      verifyHistoricalReleaseDecisionEvaluations(record, readers, budget),
    ).rejects.toThrow();
    expect(() => budget.snapshot()).toThrow();
  });

  it("rejects an altered job digest and a decision before original completion", async () => {
    const wrongJob = await fixture();
    wrongJob.finding.job = { ...wrongJob.finding.job, definitionSha256: "a".repeat(64) };
    await expect(
      verifyHistoricalReleaseDecisionEvaluations(
        wrongJob.record,
        wrongJob.readers,
        wrongJob.budget,
      ),
    ).rejects.toThrow();
    const tooEarly = await fixture();
    tooEarly.record.decidedAt = "2026-10-01T02:00:00.001Z";
    await expect(
      verifyHistoricalReleaseDecisionEvaluations(
        tooEarly.record,
        tooEarly.readers,
        tooEarly.budget,
      ),
    ).rejects.toThrow();
    expect(tooEarly.readers.findResult).not.toHaveBeenCalled();
  });
});
