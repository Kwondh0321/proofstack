import { readFileSync } from "node:fs";
import {
  EvidenceScopeSchema,
  RELEASE_DECISION_SCHEMA_VERSION,
  ReleaseDecisionDefinitionSchema,
} from "@proofstack/contracts";
import { describe, expect, it } from "vitest";
import {
  InvalidReleaseDecisionRecordError,
  validateReleaseDecisionRecord,
} from "./release-decision-record-validation.js";

const { vectors } = JSON.parse(
  readFileSync(
    new URL("../../../contracts/vectors/release-decision-definition-v1.json", import.meta.url),
    "utf8",
  ),
) as {
  vectors: {
    name: string;
    sha256: string;
    input: { definition: unknown; scope: unknown };
  }[];
};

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
