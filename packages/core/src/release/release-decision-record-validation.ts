import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type EvidenceScope,
  EvidenceScopeSchema,
  encodeReleaseDecisionDefinition,
  policyEvaluationTimestampOrderKey,
  type ReleaseDecision,
  ReleaseDecisionInputSchema,
  type ReleaseDecisionReference,
  ReleaseDecisionReferenceSchema,
  ReleaseDecisionSchema,
} from "@proofstack/contracts";
import { deriveReleaseDisposition } from "./derive-release-disposition.js";
import { digestReleaseDecisionInputDefinition } from "./release-decision-input-validation.js";

export class InvalidReleaseDecisionRecordError extends Error {
  readonly code = "release_decision_record_invalid";

  constructor(options?: ErrorOptions) {
    super("Invalid exact release decision record", options);
    this.name = "InvalidReleaseDecisionRecordError";
  }
}

/** Checks historical record integrity for an exact read. Owning evidence and authority are separate. */
export function validateReleaseDecisionRecord(input: {
  readonly expected: {
    readonly scope: EvidenceScope;
    readonly reference: ReleaseDecisionReference;
  };
  readonly record: unknown;
}): ReleaseDecision {
  try {
    const scope = EvidenceScopeSchema.parse(input.expected.scope);
    const reference = ReleaseDecisionReferenceSchema.parse(input.expected.reference);
    const record = ReleaseDecisionSchema.parse(input.record);
    const { schemaVersion: _version, definitionSha256, ...definition } = record;
    if (
      reference.decisionId !== record.decisionId ||
      reference.definitionSha256 !== definitionSha256
    )
      throw new InvalidReleaseDecisionRecordError();

    const digest = createHash("sha256")
      .update(encodeReleaseDecisionDefinition({ scope, definition }))
      .digest("hex");
    if (digest !== definitionSha256) throw new InvalidReleaseDecisionRecordError();
    return record;
  } catch (cause) {
    if (cause instanceof InvalidReleaseDecisionRecordError) throw cause;
    throw new InvalidReleaseDecisionRecordError({ cause });
  }
}

/** Verifies the original input record and its binding to a historical decision before source reads. */
export function validateReleaseDecisionRecordWithInput(input: {
  readonly expected: {
    readonly scope: EvidenceScope;
    readonly reference: ReleaseDecisionReference;
  };
  readonly record: unknown;
  readonly originalInput: unknown;
}): ReleaseDecision {
  try {
    const record = validateReleaseDecisionRecord(input);
    const {
      schemaVersion: _version,
      definitionSha256,
      ...original
    } = ReleaseDecisionInputSchema.parse(input.originalInput);

    if (
      record.input.decisionInputRequestId !== original.decisionInputRequestId ||
      record.input.definitionSha256 !== definitionSha256 ||
      !isDeepStrictEqual(record.scope, original.scope) ||
      !isDeepStrictEqual(record.candidate, original.candidate) ||
      !isDeepStrictEqual(record.selection, original.selection) ||
      record.mode !== original.mode ||
      digestReleaseDecisionInputDefinition(original.scope, original) !== definitionSha256 ||
      policyEvaluationTimestampOrderKey(record.decidedAt) <
        policyEvaluationTimestampOrderKey(original.createdAt) ||
      policyEvaluationTimestampOrderKey(record.expiresAt) >
        policyEvaluationTimestampOrderKey(original.expiresAt) ||
      deriveReleaseDisposition({
        request: original,
        selectionState: record.selectionState,
        policies: record.policies,
      }) !== record.disposition
    )
      throw new InvalidReleaseDecisionRecordError();

    return record;
  } catch (cause) {
    if (cause instanceof InvalidReleaseDecisionRecordError) throw cause;
    throw new InvalidReleaseDecisionRecordError({ cause });
  }
}
