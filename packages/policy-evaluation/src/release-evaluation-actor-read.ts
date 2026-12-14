import { readOwnedReleaseEvaluationActors } from "@proofstack/core";
import { type PolicyRecordGraphRepositories, readAndExpandPolicyRecord } from "./record-routing.js";

/** The installed readers must use the caller's held transaction for publication checks. */
export async function readReleaseEvaluationActorProvenance(
  original: Parameters<typeof readOwnedReleaseEvaluationActors>[0],
  repositories: PolicyRecordGraphRepositories,
) {
  return readOwnedReleaseEvaluationActors(original, async (witness, request) => {
    const { maxAcquisitionRecords, maxAcquisitionRecordBytes } = request.limits;
    const observed = await readAndExpandPolicyRecord(
      {
        scope: request.scope,
        source: witness.entry.source,
        evaluationTime: request.evaluationTime,
      },
      repositories,
      { maxReferences: maxAcquisitionRecords, maxReferenceBytes: maxAcquisitionRecordBytes },
      { maximumRecords: maxAcquisitionRecords, maximumRecordBytes: maxAcquisitionRecordBytes },
    );
    return observed.storage ?? null;
  });
}
