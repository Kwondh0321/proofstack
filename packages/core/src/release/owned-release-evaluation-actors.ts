import { createHash } from "node:crypto";
import {
  OpaqueIdSchema,
  type PolicyEvaluationRecordWitness,
  policyEvaluationTimestampOrderKey,
  RELEASE_EVALUATION_ACTOR_PROVENANCE_SCHEMA_VERSION,
  RELEASE_EVALUATION_SOURCE_ACTOR_FIELDS,
  ReleaseEvaluationActorProvenanceSchema,
  type ReleaseEvaluationActorSource,
  serializeEvaluationCanonicalJson,
} from "@proofstack/contracts";
import { inspectOwnedPolicyEvaluation } from "./owned-policy-evaluation.js";

function readPrincipal(record: unknown, path: string): string {
  let value = record;
  for (const part of path.slice(1).split("/")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part))
      throw new TypeError("Missing original actor field");
    value = (value as Record<string, unknown>)[part];
  }
  return OpaqueIdSchema.parse(value);
}

/** Recompute the original result and derive actor fields from exact, retained owning records. */
export async function readOwnedReleaseEvaluationEvidence(
  input: Parameters<typeof inspectOwnedPolicyEvaluation>[0],
  readRetained: (
    witness: PolicyEvaluationRecordWitness,
    request: ReturnType<typeof inspectOwnedPolicyEvaluation>["request"],
  ) => Promise<{
    readonly record: unknown;
    readonly receiptTime: string;
  } | null>,
) {
  const { budget } = input;
  budget.snapshot();
  try {
    const owned = inspectOwnedPolicyEvaluation(input);
    const sources: ReleaseEvaluationActorSource[] = [];
    const evaluatorPrincipalIds = new Set([owned.evaluation.recordedByPrincipalId]);
    let evaluatorInventoryComplete = true;
    for (const witness of owned.originalSourceWitnesses) {
      const kind = witness.entry.source.kind;
      const fields = RELEASE_EVALUATION_SOURCE_ACTOR_FIELDS[kind];
      const storage = witness.storage;
      if (storage) budget.observe(witness.entry.source);
      const retained = storage
        ? await readRetained(structuredClone(witness), structuredClone(owned.request))
        : null;
      budget.observe(retained);
      if (!storage || !retained) {
        if (fields.some(({ role }) => role === "evaluation_actor"))
          evaluatorInventoryComplete = false;
        sources.push({
          state: "unavailable",
          witness,
          reason: storage ? "owning_source_unavailable" : "original_body_unavailable",
        });
        continue;
      }
      const digest = createHash("sha256")
        .update(serializeEvaluationCanonicalJson(retained.record), "utf8")
        .digest("hex");
      if (
        digest !== storage.recordSha256 ||
        policyEvaluationTimestampOrderKey(retained.receiptTime) !==
          policyEvaluationTimestampOrderKey(storage.receiptTime)
      )
        throw new TypeError("Owning record differs from the sealed actor witness");
      const actors = fields.map(({ field, role }) => ({
        field,
        role,
        principalId: readPrincipal(retained.record, field),
      }));
      for (const actor of actors)
        if (actor.role === "evaluation_actor") evaluatorPrincipalIds.add(actor.principalId);
      sources.push({ state: "observed", witness, actors });
    }
    const actors = ReleaseEvaluationActorProvenanceSchema.parse({
      schemaVersion: RELEASE_EVALUATION_ACTOR_PROVENANCE_SCHEMA_VERSION,
      authorityBoundary: "original_evaluation_actors_only",
      scope: input.expected.scope,
      original: {
        request: input.expected.request,
        jobId: owned.job.jobId,
        snapshot: owned.job.snapshot,
        evaluation: owned.job.result,
        evaluationTime: owned.request.evaluationTime,
        evaluatorPrincipalId: owned.evaluation.recordedByPrincipalId,
        requesterPrincipalId: owned.request.createdByPrincipalId,
      },
      candidate: {
        reference: owned.request.candidate,
        authorPrincipalId: owned.candidate.createdByPrincipalId,
      },
      policy: {
        reference: owned.request.policy,
        authorPrincipalId: owned.policy.publishedByPrincipalId,
      },
      sources,
      sourceState: sources.every(({ state }) => state === "observed") ? "complete" : "unavailable",
      evaluationActorState: evaluatorInventoryComplete ? "complete" : "unavailable",
      evaluatorPrincipalIds: [...evaluatorPrincipalIds].sort(),
    });
    return {
      actors,
      evaluation: owned.evaluation,
      decidingAttempt: owned.decidingAttempt,
      prerequisites: owned.prerequisites,
    };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}

export async function readOwnedReleaseEvaluationActors(
  ...args: Parameters<typeof readOwnedReleaseEvaluationEvidence>
) {
  return (await readOwnedReleaseEvaluationEvidence(...args)).actors;
}
