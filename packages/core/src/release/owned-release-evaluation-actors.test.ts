import { describe, expect, it, vi } from "vitest";
import { ownedPolicyEvaluationFixture } from "../testing/owned-policy-evaluation-fixture.js";
import { inspectOwnedPolicyEvaluation } from "./owned-policy-evaluation.js";
import {
  readOwnedReleaseEvaluationActors,
  readOwnedReleaseEvaluationEvidence,
} from "./owned-release-evaluation-actors.js";

async function fixture() {
  const original = await ownedPolicyEvaluationFixture();
  const { candidate, policy } = inspectOwnedPolicyEvaluation(original);
  const records = { release_candidate: candidate, release_policy: policy };
  const read = vi.fn<Parameters<typeof readOwnedReleaseEvaluationActors>[1]>(
    async ({ entry, storage }) => {
      if (!storage) throw new Error("Do not look up bodies absent at the original cut");
      const { kind } = entry.source;
      if (kind !== "release_candidate" && kind !== "release_policy") return null;
      return { record: records[kind], receiptTime: storage.receiptTime };
    },
  );
  return { original, records, read };
}

describe("owning original evaluation actor provenance", () => {
  it("retains original roots and the evaluator, and reports incomplete evaluator evidence", async () => {
    const { original, records, read } = await fixture();
    const { actors, evaluation, decidingAttempt, prerequisites } =
      await readOwnedReleaseEvaluationEvidence(original, read);
    expect(actors.candidate.authorPrincipalId).toBe(records.release_candidate.createdByPrincipalId);
    expect(actors.policy.authorPrincipalId).toBe(records.release_policy.publishedByPrincipalId);
    expect(actors.evaluatorPrincipalIds).toEqual([original.evaluation.recordedByPrincipalId]);
    expect(actors.evaluationActorState).toBe("unavailable");
    expect(evaluation).toEqual(original.evaluation);
    expect(decidingAttempt.mutationFence.attemptId).toBe(original.evaluation.attemptId);
    expect(prerequisites).toEqual(inspectOwnedPolicyEvaluation(original).prerequisites);
    expect(read.mock.calls.every(([witness]) => witness.storage !== null)).toBe(true);
  });

  it("rejects an actor change in an otherwise matching source and taints the same budget", async () => {
    const { original, records, read } = await fixture();
    records.release_candidate.createdByPrincipalId = "principal_other_author";
    await expect(readOwnedReleaseEvaluationActors(original, read)).rejects.toMatchObject({
      reason: "source_read_failed",
    });
    expect(() => original.budget.snapshot()).toThrow();
  });
});
