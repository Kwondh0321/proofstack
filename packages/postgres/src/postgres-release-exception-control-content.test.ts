import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import type { PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import {
  captureReleaseExceptionControlContent,
  type ReleaseExceptionControlCapture,
  readReleaseExceptionControlObservationsOnClient,
} from "./postgres-release-exception-control-content.js";

const ports = vi.hoisted(() => ({
  authenticate: vi.fn(),
  catalogs: vi.fn(),
  content: vi.fn(),
  transact: vi.fn(),
}));
vi.mock("@proofstack/identity", () => ({ readReleaseMutationAuthentication: ports.authenticate }));
vi.mock("@proofstack/artifacts", () => ({
  ARTIFACT_OBJECT_FORMAT_OVERHEAD_BYTES: 20,
  MAX_ENCRYPTED_ARTIFACT_OBJECT_BYTES: 4096,
  readPolicyEvaluationArtifact: ports.content,
}));
vi.mock("./postgres-release-exception-control-catalogs.js", () => ({
  readGuardedReleaseExceptionControlCatalogsOnClient: ports.catalogs,
}));
vi.mock("./tenant-transaction.js", () => ({
  withExactReadCommittedScopeTransaction: ports.transact,
}));

const scope = { tenantId: "tenant_one", projectId: "project_one", environmentId: "env_one" };
const observedAt = "2026-12-14T05:00:00.000Z";
const cut = "2026-12-14T06:00:00.000Z";
const reference = {
  artifactId: "artifact_one",
  classification: "confidential",
  mediaType: "application/octet-stream",
  sha256: "a".repeat(64),
  sizeBytes: 5,
};
const catalog = {
  metadata: {
    scope,
    schemaVersion: "0.1",
    contentReference: reference,
    state: "available",
    createdAt: observedAt,
    availableAt: observedAt,
    redaction: { status: "not_required" },
    retention: { mode: "retain" },
  },
  ownership: null,
  recordSha256: "b".repeat(64),
};
const approval = { approvalId: "approval_one", definitionSha256: "c".repeat(64) };
const occurrence = {
  approval,
  controlIndex: 0,
  scope,
  reference,
  underGuards: { state: "observed", record: catalog },
};
const record = {
  ...approval,
  action: "approve",
  recordedAt: observedAt,
  expiresAt: "2026-12-15T06:00:00.000Z",
};
const principal = { capabilities: ["artifact:read"] };
const client = { query: vi.fn() } as unknown as PoolClient;
const pool = { connect: vi.fn() };
const sources = {
  catalog: { find: vi.fn() },
  objects: { get: vi.fn() },
  encryption: { decrypt: vi.fn() },
  clock: { now: () => new Date(observedAt) },
  maxObjectBytes: 25,
};

function options(): Parameters<typeof captureReleaseExceptionControlContent>[1] {
  return {
    scope,
    requestId: "request_one",
    input: { decisionInputRequestId: "input_one", definitionSha256: "d".repeat(64) },
    authentication: {} as Parameters<
      typeof captureReleaseExceptionControlContent
    >[1]["authentication"],
    budget: new ReleaseDecisionVerificationBudget({
      maxAcquisitionRecords: 20,
      maxAcquisitionRecordBytes: 32768,
      maxApprovalRecords: 10,
    }),
    catalogues: {},
    migrations: [],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.authenticate.mockReturnValue({ principal, scope });
  ports.catalogs.mockResolvedValue({
    capturedAt: cut,
    publisherArtifactCapabilities: ["artifact:read"],
    controlCatalogs: [occurrence],
    approvals: [{ exceptions: { records: [record], revocations: [] } }],
  });
  ports.transact.mockImplementation(async (_pool, _scope, read) => read(client));
  ports.content.mockResolvedValue({
    startedAt: observedAt,
    completedAt: observedAt,
    catalog,
    observation: { status: "verified", sha256: reference.sha256, sizeBytes: reference.sizeBytes },
  });
});

it("reads object content after discovery closes and pairs it with the freshly guarded catalog", async () => {
  let active = false;
  ports.transact.mockImplementation(async (_pool, _scope, read) => {
    active = true;
    try {
      return await read(client);
    } finally {
      active = false;
    }
  });
  const inspected = await ports.content();
  ports.content.mockClear();
  ports.content.mockImplementation(async () => {
    expect(active).toBe(false);
    return inspected;
  });
  const command = options();
  const capture = await captureReleaseExceptionControlContent(pool, command, sources);
  const result = await readReleaseExceptionControlObservationsOnClient(client, command, capture);
  expect(ports.content).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ scope, reference, maxReadBytes: 25 }),
    expect.any(Object),
  );
  expect(result.controls).toMatchObject([
    { ...occurrence, content: { state: "captured", ...inspected } },
  ]);
  expect(ports.catalogs).toHaveBeenCalledTimes(2);
});

it("does not open the object when capability or aggregate bytes are unavailable", async () => {
  const denied = options();
  ports.authenticate.mockReturnValueOnce({ principal: { capabilities: [] }, scope });
  const noPermission = await captureReleaseExceptionControlContent(pool, denied, sources);
  await expect(
    readReleaseExceptionControlObservationsOnClient(client, denied, noPermission),
  ).resolves.toMatchObject({
    controls: [{ content: { state: "not_inspected", reason: "authorization_unavailable" } }],
  });
  const capped = options();
  const noBytes = await captureReleaseExceptionControlContent(pool, capped, {
    ...sources,
    maxObjectBytes: 24,
  });
  await expect(
    readReleaseExceptionControlObservationsOnClient(client, capped, noBytes),
  ).resolves.toMatchObject({
    controls: [{ content: { state: "not_inspected", reason: "acquisition_unavailable" } }],
  });
  expect(ports.content).not.toHaveBeenCalled();
});

it("does not pair previously verified content once the held publisher grant loses artifact access", async () => {
  const command = options();
  const capture = await captureReleaseExceptionControlContent(pool, command, sources);
  ports.catalogs.mockResolvedValueOnce({
    capturedAt: cut,
    publisherArtifactCapabilities: [],
    controlCatalogs: [occurrence],
  });
  await expect(
    readReleaseExceptionControlObservationsOnClient(client, command, capture),
  ).resolves.toMatchObject({
    controls: [{ content: { state: "not_inspected", reason: "authorization_unavailable" } }],
  });
});

it("rejects caller-shaped content or a capture reused for a different request before reads", async () => {
  const command = options();
  const capture = await captureReleaseExceptionControlContent(pool, command, sources);
  ports.catalogs.mockClear();
  await expect(
    readReleaseExceptionControlObservationsOnClient(
      client,
      command,
      {} as ReleaseExceptionControlCapture,
    ),
  ).rejects.toThrow();
  await expect(
    readReleaseExceptionControlObservationsOnClient(
      client,
      { ...command, requestId: "request_two" },
      capture,
    ),
  ).rejects.toThrow();
  expect(ports.catalogs).not.toHaveBeenCalled();
});
