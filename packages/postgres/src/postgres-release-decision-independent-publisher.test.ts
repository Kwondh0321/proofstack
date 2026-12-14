import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readIndependentReleaseDecisionPublisherOnClient } from "./postgres-release-decision-independent-publisher.js";

const ports = vi.hoisted(() => ({
  admission: vi.fn(),
  metadataGuard: vi.fn(),
  metadata: vi.fn(),
  job: vi.fn(),
  snapshot: vi.fn(),
  result: vi.fn(),
  actors: vi.fn(),
}));

vi.mock("./postgres-release-decision-publisher-sources.js", () => ({
  readGuardedReleaseDecisionPublisherSourcesOnClient: ports.admission,
}));
vi.mock("./postgres-policy-source-ports.js", () => ({
  copyPostgresPolicyMetadataCatalogues: vi.fn(),
  createPostgresPolicySourcePorts: () => ({
    sources: { tryMetadataGuard: ports.metadataGuard },
    createMetadata: ports.metadata,
  }),
}));
vi.mock("./postgres-policy-evaluation-job-readers.js", () => ({
  readPostgresPolicyEvaluationJobForRequestOnClient: ports.job,
}));
vi.mock("./postgres-policy-result-readers.js", () => ({
  readPostgresPolicyEvaluationResultOnClient: ports.result,
}));
vi.mock("@proofstack/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@proofstack/core")>()),
  readCompletePolicyEvaluationSnapshot: ports.snapshot,
}));
vi.mock("@proofstack/policy-evaluation", () => ({
  readReleaseEvaluationEvidence: ports.actors,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const candidate = { candidateVersionId: "candidate_one" };
const plans = ["one", "two"].map((name) => ({
  request: { evaluationRequestId: `request_${name}`, policy: { policyId: `policy_${name}` } },
  requestSha256: name,
}));
const client = { query: vi.fn() } as unknown as PoolClient;
const records = { trusted: true };

function run() {
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 30,
    maxAcquisitionRecordBytes: 16384,
    maxApprovalRecords: 0,
  });
  const options = {
    scope,
    budget,
    requestId: "publication_one",
    authentication: {} as Parameters<
      typeof readIndependentReleaseDecisionPublisherOnClient
    >[1]["authentication"],
    input: { decisionInputRequestId: "input_one", definitionSha256: "a".repeat(64) },
    catalogues: {},
    migrations: [],
  };
  return { promise: readIndependentReleaseDecisionPublisherOnClient(client, options), budget };
}

describe("release decision publisher evaluator separation on the retained client", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    ports.admission.mockResolvedValue({
      scope,
      receipt: { principalId: "principal_publisher" },
      graph: { request: { candidate, evaluations: plans } },
      capturedAt: "2026-12-14T00:00:00Z",
    });
    ports.metadataGuard.mockResolvedValue(true);
    ports.metadata.mockReturnValue({ records });
    for (const plan of plans) {
      ports.job.mockResolvedValueOnce({
        request: { candidate, policy: plan.request.policy },
        job: {
          status: "completed",
          snapshot: {},
          result: {},
          jobId: plan.request.evaluationRequestId,
        },
      });
    }
    ports.snapshot.mockResolvedValue({ snapshot: {}, pageSet: {} });
    ports.result.mockResolvedValue({ id: "original_result" });
    ports.actors.mockResolvedValue({
      actors: { evaluationActorState: "complete", evaluatorPrincipalIds: ["principal_evaluator"] },
      evaluation: { id: "original_result" },
      prerequisites: { originalPolicyState: "active" },
    });
  });

  it("checks every retained plan using the exact request ID and digest", async () => {
    await expect(run().promise).resolves.toMatchObject({
      originalActors: [expect.any(Object), expect.any(Object)],
      originalEvidence: plans.map(({ request }) => ({
        graph: { job: { jobId: request.evaluationRequestId } },
        evaluation: { id: "original_result" },
        prerequisites: { originalPolicyState: "active" },
      })),
    });
    expect(ports.job.mock.calls).toEqual(
      plans.map(({ request, requestSha256 }) => [
        client,
        scope,
        { evaluationRequestId: request.evaluationRequestId, definitionSha256: requestSha256 },
      ]),
    );
    expect(ports.metadataGuard.mock.invocationCallOrder[0]).toBeLessThan(
      ports.job.mock.invocationCallOrder[0] ?? 0,
    );
    expect(ports.actors.mock.calls.every(([, usedRecords]) => usedRecords === records)).toBe(true);
  });

  it.each([
    ["an incomplete inventory", "unavailable", ["principal_evaluator"]],
    ["a publisher who evaluated the subject", "complete", ["principal_publisher"]],
  ])("fails closed for %s", async (_description, evaluationActorState, evaluatorPrincipalIds) => {
    ports.actors.mockResolvedValueOnce({
      actors: { evaluationActorState: "complete", evaluatorPrincipalIds: ["principal_evaluator"] },
    });
    ports.actors.mockResolvedValueOnce({ actors: { evaluationActorState, evaluatorPrincipalIds } });
    const { promise, budget } = run();
    await expect(promise).rejects.toMatchObject({ reason: "source_read_failed" });
    expect(ports.actors).toHaveBeenCalledTimes(2);
    expect(() => budget.snapshot()).toThrow();
  });

  it("stops before evidence reads when the policy metadata guard fails", async () => {
    ports.metadataGuard.mockRejectedValue(new Error("Unable to acquire metadata guard"));
    await expect(run().promise).rejects.toMatchObject({ reason: "source_read_failed" });
    expect(ports.metadata).not.toHaveBeenCalled();
    expect(ports.job).not.toHaveBeenCalled();
  });
});
