import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { readGuardedReleaseDecisionPolicyCutOnClient } from "./postgres-release-decision-policy-cut.js";

const readers = vi.hoisted(() => ({
  admission: vi.fn(),
  select: vi.fn(),
  policy: vi.fn(),
  lifecycle: vi.fn(),
}));
vi.mock("@proofstack/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@proofstack/core")>()),
  resolveCapturedReleaseSelectionCensus: readers.select,
}));
vi.mock("./postgres-release-exception-control-content.js", () => ({
  readReleaseExceptionControlObservationsOnClient: readers.admission,
}));
vi.mock("./postgres-release-policy-repository.js", () => ({
  readPostgresReleasePolicyOnClient: readers.policy,
  listPostgresReleasePolicyLifecycleEventsOnClient: readers.lifecycle,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const startedAt = "2026-12-14T05:00:00.000000Z";
const validUntil = "2026-12-14T06:00:00.123456Z";
const beforeExpiry = "2026-12-14T06:00:00.123455Z";
const policyReference = {
  policyId: "policy_one",
  policyVersionId: "version_one",
  definitionSha256: "a".repeat(64),
};
const policy = {
  ...policyReference,
  scope,
  publishedAt: "2026-12-14T04:00:00.000Z",
  expiresAt: "2026-12-15T06:00:00.000Z",
};
const candidateTarget = { binding: "target_one" };
const selection = { selectionVersionId: "selection_one" };
const selectionSource = { state: "complete", records: [], lifecycle: [] };
const admission = {
  capturedAt: startedAt,
  credentialExpiresAt: validUntil,
  scope,
  receipt: { principalId: "publisher_one" },
  selectionSource,
  approvals: [],
  originalEvidence: [{ evaluation: { recoveryEpoch: 2 } }],
  graph: {
    candidate: { target: candidateTarget },
    request: { selection, expiresAt: validUntil },
    policies: [policy],
  },
};

function run(cut = beforeExpiry, acquired = true, epoch = "2") {
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 50,
    maxAcquisitionRecordBytes: 16384,
    maxApprovalRecords: 10,
  });
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ acquired }] })
    .mockResolvedValueOnce({ rows: [{ captured_at: cut, recovery_epoch: epoch }] });
  const client = { query } as unknown as PoolClient;
  type Args = Parameters<typeof readGuardedReleaseDecisionPolicyCutOnClient>;
  const options = { budget } as Args[1];
  return {
    client,
    budget,
    query,
    result: readGuardedReleaseDecisionPolicyCutOnClient(client, options, {} as Args[2]),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  readers.admission.mockResolvedValue(admission);
  readers.select.mockReturnValue({
    state: "current",
    active: [{ candidateTarget, authorizedPublisherPrincipalIds: ["publisher_one"] }],
  });
  readers.policy.mockResolvedValue(policy);
  readers.lifecycle.mockResolvedValue([]);
});

it("reads guarded policy sources before resolving selection one microsecond before expiry", async () => {
  const { client, query, result, budget } = run();
  await expect(result).resolves.toMatchObject({
    capturedAt: beforeExpiry,
    recoveryEpoch: 2,
    originalEvidence: [{ epochState: "current", evaluation: { recoveryEpoch: 2 } }],
    policySources: [{ state: "current", reference: policyReference }],
  });
  expect(readers.lifecycle).toHaveBeenCalledExactlyOnceWith(client, scope, "version_one");
  expect(query.mock.invocationCallOrder[0]).toBeLessThan(
    readers.lifecycle.mock.invocationCallOrder[0] ?? 0,
  );
  expect(readers.lifecycle.mock.invocationCallOrder[0]).toBeLessThan(
    query.mock.invocationCallOrder[1] ?? 0,
  );
  expect(readers.select).toHaveBeenCalledExactlyOnceWith({
    scope,
    reference: selection,
    capturedAt: beforeExpiry,
    census: selectionSource,
    budget,
  });
});

it("retains a withdrawal at the exact cut", async () => {
  const terminal = { kind: "withdrawn", scope, policy: policyReference, occurredAt: beforeExpiry };
  readers.lifecycle.mockResolvedValue([terminal]);
  await expect(run().result).resolves.toMatchObject({
    policySources: [{ state: "withdrawn", terminal }],
  });
});

it("retains only the exact successor with the original predecessor reference", async () => {
  const successorReference = {
    ...policyReference,
    policyVersionId: "version_two",
    definitionSha256: "b".repeat(64),
  };
  const successor = { ...policy, ...successorReference, predecessor: policyReference };
  const terminal = {
    kind: "superseded",
    scope,
    policy: policyReference,
    successor: successorReference,
    occurredAt: beforeExpiry,
  };
  readers.lifecycle.mockResolvedValue([terminal]);
  readers.policy.mockResolvedValueOnce(policy).mockResolvedValueOnce(successor);
  await expect(run().result).resolves.toMatchObject({
    policySources: [{ state: "superseded", successor, terminal }],
  });
  readers.policy
    .mockResolvedValueOnce(policy)
    .mockResolvedValueOnce({ ...successor, predecessor: null });
  await expect(run().result).rejects.toMatchObject({ reason: "source_read_failed" });
});

it.each(["credential", "input"] as const)("rejects at the exact %s expiry", async (binding) => {
  const later = "2026-12-14T07:00:00.000000Z";
  readers.admission.mockResolvedValueOnce({
    ...admission,
    credentialExpiresAt: binding === "credential" ? validUntil : later,
    graph: {
      ...admission.graph,
      request: { selection, expiresAt: binding === "input" ? validUntil : later },
    },
  });
  const { result, budget } = run(validUntil);
  await expect(result).rejects.toMatchObject({ reason: "source_read_failed" });
  expect(readers.select).not.toHaveBeenCalled();
  expect(() => budget.snapshot()).toThrow();
});

it("stops before any policy read when its native guard cannot be acquired", async () => {
  await expect(run(beforeExpiry, false).result).rejects.toMatchObject({
    reason: "source_read_failed",
  });
  expect(readers.policy).not.toHaveBeenCalled();
  expect(readers.lifecycle).not.toHaveBeenCalled();
});

it("preserves an older completed result as stale and rejects an impossible future epoch", async () => {
  await expect(run(beforeExpiry, true, "3").result).resolves.toMatchObject({
    recoveryEpoch: 3,
    originalEvidence: [{ epochState: "stale", evaluation: { recoveryEpoch: 2 } }],
  });
  await expect(run(beforeExpiry, true, "1").result).rejects.toMatchObject({
    reason: "source_read_failed",
  });
});

it("rejects an out-of-range row without rounding the native epoch", async () => {
  await expect(run(beforeExpiry, true, "9007199254740993").result).rejects.toMatchObject({
    reason: "source_read_failed",
  });
});
