import type { ReleaseDecision } from "@proofstack/contracts";
import { validateReleaseDecisionRecord } from "./release-decision-record-validation.js";

/** Stable retry identity after the caller has checked current publication authority. */
export function releaseDecisionPublicationRetryIntent(record: ReleaseDecision) {
  return {
    scope: record.scope,
    decisionId: record.decisionId,
    input: record.input,
    rationale: record.rationale,
    publisher: {
      principalId: record.publisher.principalId,
      principalType: record.publisher.principalType,
      authenticationMethod: record.publisher.authenticationMethod,
    },
  };
}

/** Derive the immutable outbox envelope. This operation has no write or authority effects. */
export function buildReleaseDecisionOutboxIntent(
  input: Parameters<typeof validateReleaseDecisionRecord>[0],
) {
  const record = validateReleaseDecisionRecord(input);
  return {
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
      // Preserve the exact cut independently of PostgreSQL's timestamptz precision.
      decidedAt: record.decidedAt,
    },
  } as const;
}
