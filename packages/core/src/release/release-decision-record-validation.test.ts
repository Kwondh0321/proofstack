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
import { describe, expect, it } from "vitest";
import {
  InvalidReleaseDecisionRecordError,
  validateReleaseDecisionRecord,
  validateReleaseDecisionRecordWithInput,
} from "./release-decision-record-validation.js";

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
