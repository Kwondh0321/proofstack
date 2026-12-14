import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { readGuardedReleaseExceptionControlCatalogsOnClient } from "./postgres-release-exception-control-catalogs.js";

const readers = vi.hoisted(() => ({ review: vi.fn(), catalog: vi.fn(), project: vi.fn() }));
vi.mock("@proofstack/artifacts", () => ({ projectGuardedArtifactCatalog: readers.project }));
vi.mock("./postgres-artifact-catalog-repository.js", () => ({
  readPostgresArtifactCatalogOnClient: readers.catalog,
}));
vi.mock("./postgres-release-decision-review-censuses.js", () => ({
  readGuardedReleaseDecisionReviewCensusesOnClient: readers.review,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const first = { artifactId: "artifact_one", sha256: "a".repeat(64), sizeBytes: 5 };
const second = { artifactId: "artifact_two", sha256: "b".repeat(64), sizeBytes: 6 };
const record = { approvalId: "approval_one", definitionSha256: "c".repeat(64) };
const observed = {
  metadata: { scope, contentReference: first },
  ownership: null,
  recordSha256: "d".repeat(64),
};

function run(acquired = true) {
  const query = vi.fn().mockResolvedValue({ rows: [{ acquired }] });
  const client = { query } as unknown as PoolClient;
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 30,
    maxAcquisitionRecordBytes: 16384,
    maxApprovalRecords: 10,
  });
  const options = { budget } as Parameters<
    typeof readGuardedReleaseExceptionControlCatalogsOnClient
  >[1];
  return {
    client,
    query,
    budget,
    result: readGuardedReleaseExceptionControlCatalogsOnClient(client, options),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  readers.review.mockResolvedValue({
    scope,
    approvals: [
      {
        exceptions: {
          records: [
            { ...record, compensatingControls: [second, first] },
            { ...record, approvalId: "approval_two", compensatingControls: [first] },
          ],
        },
      },
    ],
  });
  readers.catalog.mockResolvedValueOnce(null).mockResolvedValueOnce({ private: "opaque" });
  readers.project.mockReturnValue(observed);
});

it("guards sorted unique artifacts and retains every exact approval occurrence", async () => {
  const { result, client, query } = run();
  await expect(result).resolves.toMatchObject({
    controlCatalogs: [
      { approval: record, controlIndex: 0, reference: second, underGuards: { state: "missing" } },
      {
        approval: record,
        controlIndex: 1,
        reference: first,
        underGuards: { state: "observed", record: observed },
      },
      {
        approval: { approvalId: "approval_two" },
        controlIndex: 0,
        reference: first,
        underGuards: { state: "observed", record: observed },
      },
    ],
  });
  expect(query.mock.calls.map(([, values]) => values)).toEqual([
    ["artifact_one"],
    ["artifact_two"],
  ]);
  expect(query.mock.invocationCallOrder[1]).toBeLessThan(
    readers.catalog.mock.invocationCallOrder[0] ?? 0,
  );
  expect(readers.catalog.mock.calls).toEqual([
    [client, scope, "artifact_two"],
    [client, scope, "artifact_one"],
  ]);
});

it("retains only an invalid fingerprint when the catalog descriptor differs", async () => {
  readers.project.mockReturnValue({
    ...observed,
    metadata: { ...observed.metadata, contentReference: { ...first, sizeBytes: 7 } },
  });
  const { result } = run();
  const { controlCatalogs } = await result;
  expect(controlCatalogs[1]?.underGuards).toEqual({
    state: "invalid",
    observedRecordSha256: observed.recordSha256,
  });
});

it("fails before catalog reads if any source guard cannot be acquired", async () => {
  const { result, budget } = run(false);
  await expect(result).rejects.toMatchObject({ reason: "source_read_failed" });
  expect(readers.catalog).not.toHaveBeenCalled();
  expect(() => budget.snapshot()).toThrow();
});
