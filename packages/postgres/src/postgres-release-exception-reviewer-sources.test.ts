import type { ReleaseApprovalReviewerReceipt } from "@proofstack/contracts";
import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { readReleaseExceptionReviewerSourcesOnClient } from "./postgres-release-exception-reviewer-sources.js";

const ports = vi.hoisted(() => ({ guard: vi.fn(), session: vi.fn(), binding: vi.fn() }));
vi.mock("./postgres-release-oidc-sources.js", () => ({
  tryPostgresReleaseOidcSourceGuardOnClient: ports.guard,
  readPostgresReleaseOidcSessionOnClient: ports.session,
  readPostgresReleaseOidcBindingOnClient: ports.binding,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const client = { query: vi.fn() } as unknown as PoolClient;
const first = {
  principalId: "reviewer_one",
  credentialId: "session_one",
  principalType: "user",
  authenticationMethod: "oidc",
  authenticatedAt: "2026-12-16T00:00:00.000Z",
  requestId: "request_one",
} as const satisfies ReleaseApprovalReviewerReceipt;
const second = { ...first, credentialId: "session_two" };
const identity = { kind: "oidc_binding", bindingId: "binding_one", principalId: first.principalId };
const session = { bindingId: identity.bindingId, principalId: first.principalId };

function run(receipts: readonly ReleaseApprovalReviewerReceipt[] = [first]) {
  const budget = new ReleaseDecisionVerificationBudget({
    maxAcquisitionRecords: 40,
    maxAcquisitionRecordBytes: 16384,
    maxApprovalRecords: 8,
  });
  return {
    budget,
    result: readReleaseExceptionReviewerSourcesOnClient(client, scope, receipts, budget),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.guard.mockResolvedValue(true);
  ports.session.mockImplementation(async (_client, _scope, credentialId) => ({
    ...session,
    credentialId,
  }));
  ports.binding.mockResolvedValue({ identity, state: "inactive", capabilities: [] });
});

it("retains each guarded original session and shares the owning binding observation", async () => {
  const { result, budget } = run([second, first, first]);
  await expect(result).resolves.toMatchObject(
    [first, second].map(({ credentialId }) => ({
      credential: { state: "observed", reference: { credentialId } },
      grant: { state: "observed", record: { identity, state: "inactive" } },
    })),
  );
  expect(ports.guard.mock.calls).toEqual([
    [client, "oidc_session", "session_one"],
    [client, "oidc_session", "session_two"],
    [client, "oidc_binding", "binding_one"],
  ]);
  expect(ports.session).toHaveBeenCalledTimes(4);
  expect(ports.binding).toHaveBeenCalledExactlyOnceWith(client, scope, "binding_one", budget);
  expect(ports.guard.mock.invocationCallOrder[2]).toBeLessThan(
    ports.session.mock.invocationCallOrder[2] ?? 0,
  );
});

it("preserves missing original credentials without looking up a replacement login", async () => {
  ports.session.mockResolvedValue(null);
  await expect(run().result).resolves.toEqual([
    {
      credential: {
        state: "missing",
        reference: {
          kind: "oidc_session",
          credentialId: first.credentialId,
          principalId: first.principalId,
        },
      },
      grant: null,
    },
  ]);
  expect(ports.binding).not.toHaveBeenCalled();
});

it("fails when the original session changes before its binding guard is held", async () => {
  ports.session
    .mockResolvedValueOnce(session)
    .mockResolvedValueOnce({ ...session, bindingId: "binding_other" });
  const { result, budget } = run();
  await expect(result).rejects.toMatchObject({ reason: "source_read_failed" });
  expect(ports.binding).not.toHaveBeenCalled();
  expect(() => budget.snapshot()).toThrow();
});
