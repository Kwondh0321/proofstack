import { createHash } from "node:crypto";
import {
  type EvidenceScope,
  EvidenceScopeSchema,
  encodeReleaseDecisionDefinition,
  type ReleaseDecision,
  type ReleaseDecisionReference,
  ReleaseDecisionReferenceSchema,
  ReleaseDecisionSchema,
} from "@proofstack/contracts";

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
