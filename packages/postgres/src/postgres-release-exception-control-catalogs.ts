import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { projectGuardedArtifactCatalog } from "@proofstack/artifacts";
import {
  encodeEvaluationCanonicalJson,
  type ReleaseDecisionControlObservation,
} from "@proofstack/contracts";
import { InvalidReleaseDecisionRecordError, releaseApprovalReference } from "@proofstack/core";
import type { PoolClient } from "pg";
import { readPostgresArtifactCatalogOnClient } from "./postgres-artifact-catalog-repository.js";
import { readGuardedReleaseDecisionReviewCensusesOnClient } from "./postgres-release-decision-review-censuses.js";

type ControlCatalog = Pick<
  ReleaseDecisionControlObservation,
  "approval" | "controlIndex" | "scope" | "reference" | "underGuards"
>;

/** Keep the native catalog half of each exact rule exception control under the decision guards. */
export async function readGuardedReleaseExceptionControlCatalogsOnClient(
  client: PoolClient,
  options: Parameters<typeof readGuardedReleaseDecisionReviewCensusesOnClient>[1],
) {
  const admitted = await readGuardedReleaseDecisionReviewCensusesOnClient(client, options);
  const { scope, approvals } = admitted;
  const { budget } = options;
  try {
    const occurrences: Omit<ControlCatalog, "underGuards">[] = [];
    const artifactIds = new Set<string>();
    for (const { exceptions } of approvals) {
      for (const record of exceptions.records) {
        const approval = releaseApprovalReference(record);
        for (const [controlIndex, reference] of record.compensatingControls.entries()) {
          const occurrence = { approval, controlIndex, scope, reference };
          budget.observe(occurrence);
          occurrences.push(occurrence);
          artifactIds.add(reference.artifactId);
        }
      }
    }
    for (const artifactId of [...artifactIds].sort()) {
      const { rows } = await client.query<{ acquired: unknown }>(
        "SELECT public.proofstack_try_lock_policy_evaluation_source('artifact',$1) AS acquired",
        [artifactId],
      );
      budget.observe(rows);
      if (rows.length !== 1 || rows[0]?.acquired !== true)
        throw new InvalidReleaseDecisionRecordError();
    }
    const catalogs = new Map<string, ControlCatalog["underGuards"]>();
    for (const artifactId of artifactIds) {
      const entry = await readPostgresArtifactCatalogOnClient(client, scope, artifactId);
      // A present catalog also requires the owning fixture-binding lookup, even when absent.
      budget.observe(entry, "metadata", entry ? 2 : 1);
      if (!entry) {
        catalogs.set(artifactId, { state: "missing" });
        continue;
      }
      const record = projectGuardedArtifactCatalog(entry);
      catalogs.set(
        artifactId,
        record &&
          isDeepStrictEqual(record.metadata.scope, scope) &&
          record.metadata.contentReference.artifactId === artifactId
          ? { state: "observed", record }
          : {
              state: "invalid",
              observedRecordSha256: createHash("sha256")
                .update(encodeEvaluationCanonicalJson(entry))
                .digest("hex"),
            },
      );
    }
    const controlCatalogs: ControlCatalog[] = occurrences.map((occurrence) => {
      const catalog = catalogs.get(occurrence.reference.artifactId);
      if (!catalog) throw new InvalidReleaseDecisionRecordError();
      const underGuards =
        catalog.state === "observed" &&
        !isDeepStrictEqual(catalog.record.metadata.contentReference, occurrence.reference)
          ? { state: "invalid" as const, observedRecordSha256: catalog.record.recordSha256 }
          : catalog;
      const row = { ...occurrence, underGuards };
      budget.observe(row);
      return row;
    });
    return { ...admitted, controlCatalogs };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
