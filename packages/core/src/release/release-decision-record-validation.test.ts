import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  EvidenceScopeSchema,
  encodeReleaseDecisionDefinition,
  RELEASE_DECISION_INPUT_SCHEMA_VERSION,
  RELEASE_DECISION_SCHEMA_VERSION,
  type ReleaseDecisionDefinition,
  ReleaseDecisionDefinitionSchema,
  ReleaseDecisionInputSchema,
} from "@proofstack/contracts";
import { describe, expect, it, vi } from "vitest";
import { MemoryReleaseDecisionInputRepository } from "../testing/memory-release-decision-input-repository.js";
import { releaseDecisionInputRepositoryFixture } from "../testing/release-decision-input-repository-fixtures.js";
import {
  buildReleaseDecisionOutboxIntent,
  releaseDecisionPublicationRetryIntent,
} from "./release-decision-publication-intent.js";
import {
  InvalidReleaseDecisionRecordError,
  readHistoricalReleaseDecision,
  validateReleaseDecisionRecord,
  validateReleaseDecisionRecordWithInput,
} from "./release-decision-record-validation.js";
import { ReleaseDecisionVerificationBudget } from "./release-decision-verification-budget.js";

type Vector = {
  name: string;
  sha256: string;
  input: { definition: unknown; scope: unknown };
};
function readVectors(name: string): Vector[] {
  const { vectors } = JSON.parse(
    readFileSync(
      new URL(`../../../contracts/vectors/${name}-definition-v1.json`, import.meta.url),
      "utf8",
    ),
  ) as { vectors: Vector[] };
  return vectors;
}
const vectors = readVectors("release-decision");
const inputVectors = readVectors("release-decision-input");

function fixture(vector: (typeof vectors)[number]) {
  const definition = ReleaseDecisionDefinitionSchema.parse(vector.input.definition);
  const scope = EvidenceScopeSchema.parse(vector.input.scope);
  return {
    expected: {
      scope,
      reference: { decisionId: definition.decisionId, definitionSha256: vector.sha256 },
    },
    record: {
      ...definition,
      definitionSha256: vector.sha256,
      schemaVersion: RELEASE_DECISION_SCHEMA_VERSION,
    },
  };
}

function firstFixture() {
  const vector = vectors[0];
  if (!vector) throw new Error("Missing release decision vector");
  return fixture(vector);
}

function withOriginalInput(input: ReturnType<typeof fixture>) {
  const original = inputVectors.find(
    (vector) => vector.sha256 === input.record.input.definitionSha256,
  );
  if (!original) throw new Error("Missing original release decision input vector");
  return {
    ...input,
    originalInput: ReleaseDecisionInputSchema.parse({
      ...(original.input.definition as object),
      definitionSha256: original.sha256,
      schemaVersion: RELEASE_DECISION_INPUT_SCHEMA_VERSION,
    }),
  };
}

function rehashDecision(
  input: ReturnType<typeof fixture>,
  change: Partial<ReleaseDecisionDefinition>,
) {
  const { definitionSha256: _digest, schemaVersion, ...original } = input.record;
  const definition = { ...original, ...change };
  const definitionSha256 = createHash("sha256")
    .update(encodeReleaseDecisionDefinition({ scope: input.expected.scope, definition }))
    .digest("hex");
  return {
    expected: {
      ...input.expected,
      reference: { ...input.expected.reference, definitionSha256 },
    },
    record: { ...definition, definitionSha256, schemaVersion },
  };
}

describe("release decision publication identity", () => {
  it.each(vectors)("derives the exact metadata-only event for $name", (vector) => {
    const input = fixture(vector);
    const { record } = input;
    expect(buildReleaseDecisionOutboxIntent(input)).toEqual({
      schemaVersion: "0.1",
      eventType: "release.decision.recorded",
      aggregateType: "release_decision",
      aggregateId: record.decisionId,
      tenantId: record.scope.tenantId,
      createdAt: record.decidedAt,
      payload: {
        projectId: record.scope.projectId,
        environmentId: record.scope.environmentId,
        decisionId: record.decisionId,
        definitionSha256: record.definitionSha256,
        decidedAt: record.decidedAt,
      },
    });
  });

  it("retains the exact decision cut and rejects a changed body under its original digest", () => {
    const decidedAt = "2026-10-15T12:02:00.000001000001Z";
    const input = rehashDecision(firstFixture(), { decidedAt });
    const event = buildReleaseDecisionOutboxIntent(input);
    expect(event.createdAt).toBe(decidedAt);
    expect(event.payload.decidedAt).toBe(decidedAt);
    input.record.rationale = "Modified after publication";
    expect(() => buildReleaseDecisionOutboxIntent(input)).toThrow(
      InvalidReleaseDecisionRecordError,
    );
  });

  it("preserves retry identity across fresh authentication and derived cut changes", () => {
    const input = firstFixture();
    const { publisher } = input.record;
    const fresh = rehashDecision(input, {
      decidedAt: "2026-10-15T12:03:00.000001Z",
      publisher: { ...publisher, credentialId: "credential_new", requestId: "request-new" },
    });
    const original = releaseDecisionPublicationRetryIntent(input.record);
    expect(fresh.record.definitionSha256).not.toBe(input.record.definitionSha256);
    expect(releaseDecisionPublicationRetryIntent(fresh.record)).toEqual(original);
    for (const change of [
      { rationale: "Different release intent" },
      { input: { ...input.record.input, definitionSha256: "f".repeat(64) } },
      { publisher: { ...publisher, principalId: "principal_different" } },
    ]) {
      expect(
        releaseDecisionPublicationRetryIntent(rehashDecision(input, change).record),
      ).not.toEqual(original);
    }
  });
});

describe("historical release decision record integrity", () => {
  it.each(vectors)("retains the original $name record and digest", (vector) => {
    const input = fixture(vector);
    const checked = validateReleaseDecisionRecord(input);
    expect(checked).toEqual(input.record);
    expect(checked).not.toBe(input.record);
  });

  it.each(["tenantId", "projectId", "environmentId"] as const)(
    "requires the exact owning %s",
    (field) => {
      const input = firstFixture();
      input.expected.scope[field] = "different_scope";
      expect(() => validateReleaseDecisionRecord(input)).toThrow(InvalidReleaseDecisionRecordError);
    },
  );

  it("rejects an otherwise well-formed record with modified historical material", () => {
    const input = firstFixture();
    input.record.rationale = "A different rationale";
    expect(() => validateReleaseDecisionRecord(input)).toThrow(InvalidReleaseDecisionRecordError);
  });

  it("requires the exact decision identity and digest independently of record integrity", () => {
    const input = firstFixture();
    expect(() =>
      validateReleaseDecisionRecord({
        ...input,
        expected: {
          ...input.expected,
          reference: { ...input.expected.reference, decisionId: "another_decision" },
        },
      }),
    ).toThrow(InvalidReleaseDecisionRecordError);
    input.expected.reference.definitionSha256 = "a".repeat(64);
    expect(() => validateReleaseDecisionRecord(input)).toThrow(InvalidReleaseDecisionRecordError);
  });
});

describe("historical release decision binding to the original input", () => {
  it.each(vectors)("binds the $name decision to its original input vector", (vector) => {
    const input = withOriginalInput(fixture(vector));
    expect(validateReleaseDecisionRecordWithInput(input)).toEqual(input.record);
  });

  it("rejects a modified original input claiming the retained digest", () => {
    const input = withOriginalInput(firstFixture());
    input.originalInput.rationale = "Changed original rationale";
    expect(() => validateReleaseDecisionRecordWithInput(input)).toThrow(
      InvalidReleaseDecisionRecordError,
    );
  });

  it("rejects a substituted evaluation request even when the decision digest is valid", () => {
    const input = withOriginalInput(firstFixture());
    const policies = structuredClone(input.record.policies);
    const member = policies[0];
    if (!member) throw new Error("Missing test policy");
    member.request.definitionSha256 = "f".repeat(64);
    const changed = { ...input, ...rehashDecision(input, { policies }) };
    expect(validateReleaseDecisionRecord(changed)).toEqual(changed.record);
    expect(() => validateReleaseDecisionRecordWithInput(changed)).toThrow(
      InvalidReleaseDecisionRecordError,
    );
  });

  it.each(["candidate", "selection"] as const)(
    "rejects a rehashed decision referencing a different %s version",
    (source) => {
      const input = withOriginalInput(firstFixture());
      const change = { [source]: { ...input.record[source], definitionSha256: "f".repeat(64) } };
      const changed = { ...input, ...rehashDecision(input, change) };
      expect(validateReleaseDecisionRecord(changed)).toEqual(changed.record);
      expect(() => validateReleaseDecisionRecordWithInput(changed)).toThrow(
        InvalidReleaseDecisionRecordError,
      );
    },
  );

  it("rejects a rehashed decision outside the original input validity interval", () => {
    const input = withOriginalInput(firstFixture());
    const changed = {
      ...input,
      ...rehashDecision(input, { expiresAt: "2026-10-15T12:11:00.000001Z" }),
    };
    expect(validateReleaseDecisionRecord(changed)).toEqual(changed.record);
    expect(() => validateReleaseDecisionRecordWithInput(changed)).toThrow(
      InvalidReleaseDecisionRecordError,
    );
  });
});

async function historicalReadFixture() {
  const base = firstFixture();
  const graph = releaseDecisionInputRepositoryFixture("historical", base.expected.scope);
  const { request } = graph;
  const policies = request.evaluations.map((plan, index) => {
    const owner = graph.policies[index];
    const template = base.record.policies[index];
    if (!owner || template?.state !== "evaluated") throw new Error("Missing policy fixture");
    return {
      ...template,
      mode: plan.mode,
      policy: plan.request.policy,
      request: {
        evaluationRequestId: plan.request.evaluationRequestId,
        definitionSha256: plan.requestSha256,
      },
      ruleCount: owner.rules.length,
      rules: owner.rules.map((rule, ruleIndex) => ({
        ruleId: rule.ruleId,
        ruleIndex,
        predicateKind: rule.predicate.kind,
        nonWaivable: rule.nonWaivable,
        originalOutcome: "indeterminate" as const,
        status: "unresolved" as const,
        reason: "evidence_indeterminate" as const,
        supportingApprovals: [],
      })),
    };
  });
  const exact = rehashDecision(base, {
    candidate: request.candidate,
    selection: request.selection,
    input: {
      decisionInputRequestId: request.decisionInputRequestId,
      definitionSha256: request.definitionSha256,
    },
    disposition: "hold",
    policies,
  });
  const inputs = new MemoryReleaseDecisionInputRepository();
  await inputs.publishReleaseDecisionInput(graph);
  const readers = {
    findReleaseDecision: vi.fn(async () => structuredClone(exact.record)),
    findReleaseDecisionInput: vi.fn(inputs.findReleaseDecisionInput.bind(inputs)),
  };
  const budget = new ReleaseDecisionVerificationBudget(request.verificationLimits);
  return { exact, readers, budget, read: { ...exact.expected, readers, budget } };
}

describe("historical release decision owning read", () => {
  it("uses the same exact scope and verification budget to retrieve the validated original graph", async () => {
    const { exact, readers, read, budget } = await historicalReadFixture();
    await expect(readHistoricalReleaseDecision(read)).resolves.toEqual(exact.record);
    expect(readers.findReleaseDecision).toHaveBeenCalledExactlyOnceWith(read.scope, read.reference);
    expect(readers.findReleaseDecisionInput).toHaveBeenCalledExactlyOnceWith(
      read.scope,
      exact.record.input.decisionInputRequestId,
      budget,
    );
    expect(budget.snapshot().records).toBeGreaterThan(2);
  });

  it("returns absence without input reads only when the decision is missing", async () => {
    const { read, readers } = await historicalReadFixture();
    await expect(
      readHistoricalReleaseDecision({
        ...read,
        readers: { ...readers, findReleaseDecision: async () => null },
      }),
    ).resolves.toBeNull();
    expect(readers.findReleaseDecisionInput).not.toHaveBeenCalled();
  });

  it("taints the verification budget when the retained original input is missing", async () => {
    const { read, readers, budget } = await historicalReadFixture();
    readers.findReleaseDecisionInput.mockResolvedValue(null);
    await expect(readHistoricalReleaseDecision(read)).rejects.toMatchObject({
      reason: "source_read_failed",
    });
    expect(() => budget.snapshot()).toThrow();
  });

  it("rejects a different decision scope before requesting its original input", async () => {
    const { read, readers } = await historicalReadFixture();
    await expect(
      readHistoricalReleaseDecision({
        ...read,
        scope: { ...read.scope, projectId: "other_project" },
      }),
    ).rejects.toMatchObject({ reason: "source_read_failed" });
    expect(readers.findReleaseDecisionInput).not.toHaveBeenCalled();
  });

  it("rejects a substituted rule in a validly hashed decision", async () => {
    const { exact, read, readers } = await historicalReadFixture();
    const policies = structuredClone(exact.record.policies);
    const member = policies[0];
    if (member?.state !== "evaluated" || !member.rules[0]) throw new Error("Missing rule fixture");
    member.rules[0].nonWaivable = !member.rules[0].nonWaivable;
    const changed = rehashDecision(exact, { policies });
    readers.findReleaseDecision.mockResolvedValue(changed.record);
    await expect(
      readHistoricalReleaseDecision({ ...read, ...changed.expected }),
    ).rejects.toMatchObject({ reason: "source_read_failed" });
  });
});
