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
import { validateReleaseDecisionInputGraph } from "./release-decision-input-graph-validation.js";
import type { ReleaseDecisionInputRepository } from "./release-decision-input-repository.js";
import { digestReleaseDecisionInputDefinition } from "./release-decision-input-validation.js";
import { ReleaseDecisionVerificationBudget } from "./release-decision-verification-budget.js";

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
    verifyOriginalInput(record, input.originalInput);
    return record;
  } catch (cause) {
    if (cause instanceof InvalidReleaseDecisionRecordError) throw cause;
    throw new InvalidReleaseDecisionRecordError({ cause });
  }
}

function verifyOriginalInput(record: ReleaseDecision, raw: unknown): void {
  const {
    schemaVersion: _version,
    definitionSha256,
    ...original
  } = ReleaseDecisionInputSchema.parse(raw);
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
}

export interface HistoricalReleaseDecisionReaders
  extends Pick<ReleaseDecisionInputRepository, "findReleaseDecisionInput"> {
  /** Returns null for absence. Stored row bodies are untrusted until validation. */
  findReleaseDecision(scope: EvidenceScope, reference: ReleaseDecisionReference): Promise<unknown>;
}

/** Read after scope authorization. Verifies planning witnesses, not evaluation or current authority. */
export async function readHistoricalReleaseDecision(input: {
  readonly scope: EvidenceScope;
  readonly reference: ReleaseDecisionReference;
  readonly readers: HistoricalReleaseDecisionReaders;
  readonly budget: ReleaseDecisionVerificationBudget;
}): Promise<ReleaseDecision | null> {
  const { budget, readers } = input;
  if (!(budget instanceof ReleaseDecisionVerificationBudget))
    throw new InvalidReleaseDecisionRecordError();
  budget.snapshot();
  try {
    const scope = EvidenceScopeSchema.parse(input.scope);
    const reference = ReleaseDecisionReferenceSchema.parse(input.reference);
    budget.observe({ scope, reference });
    const raw = await readers.findReleaseDecision(scope, reference);
    budget.observe(raw);
    if (raw === null) return null;

    const record = validateReleaseDecisionRecord({ expected: { scope, reference }, record: raw });
    const original = await readers.findReleaseDecisionInput(
      scope,
      record.input.decisionInputRequestId,
      budget,
    );
    if (original === null) throw new InvalidReleaseDecisionRecordError();
    const graph = validateReleaseDecisionInputGraph(original);
    verifyOriginalInput(record, graph.request);
    for (const [index, finding] of record.policies.entries()) {
      if (finding.state === "unavailable") continue;
      const policy = graph.policies[index];
      if (
        !policy ||
        finding.rules.length !== policy.rules.length ||
        finding.rules.some((rule, ruleIndex) => {
          const original = policy.rules[ruleIndex];
          return (
            !original ||
            rule.ruleId !== original.ruleId ||
            rule.predicateKind !== original.predicate.kind ||
            rule.nonWaivable !== original.nonWaivable
          );
        })
      )
        throw new InvalidReleaseDecisionRecordError();
    }
    return record;
  } catch (cause) {
    return budget.rejectSourceRead(
      cause instanceof InvalidReleaseDecisionRecordError
        ? cause
        : new InvalidReleaseDecisionRecordError({ cause }),
    );
  }
}
