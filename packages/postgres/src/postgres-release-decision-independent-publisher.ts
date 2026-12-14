import { isDeepStrictEqual } from "node:util";
import type { ReleaseEvaluationActorProvenance } from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  readCompletePolicyEvaluationSnapshot,
} from "@proofstack/core";
import { readReleaseEvaluationActorProvenance } from "@proofstack/policy-evaluation";
import type { PoolClient } from "pg";
import type { Migration } from "./migrations.js";
import { readPostgresPolicyEvaluationJobForRequestOnClient } from "./postgres-policy-evaluation-job-readers.js";
import { readPostgresPolicyEvaluationResultOnClient } from "./postgres-policy-result-readers.js";
import {
  readPostgresPolicySnapshotOnClient,
  readPostgresPolicySnapshotPageOnClient,
} from "./postgres-policy-snapshot-readers.js";
import {
  copyPostgresPolicyMetadataCatalogues,
  createPostgresPolicySourcePorts,
  type PostgresPolicyMetadataCatalogues,
} from "./postgres-policy-source-ports.js";
import { readGuardedReleaseDecisionPublisherSourcesOnClient } from "./postgres-release-decision-publisher-sources.js";

/** Resolve publisher separation from the exact planned evaluations on the retained native client. */
export async function readIndependentReleaseDecisionPublisherOnClient(
  client: PoolClient,
  options: Parameters<typeof readGuardedReleaseDecisionPublisherSourcesOnClient>[1] & {
    readonly catalogues: PostgresPolicyMetadataCatalogues;
    readonly migrations: readonly Migration[];
  },
) {
  const { budget } = options;
  const admitted = await readGuardedReleaseDecisionPublisherSourcesOnClient(client, options);
  const { scope, graph, receipt, capturedAt } = admitted;
  try {
    const observe = async <T>(work: () => Promise<T>): Promise<T> => {
      budget.snapshot();
      const value = await work();
      budget.observe(value ?? null);
      return value;
    };
    const { sources, createMetadata } = createPostgresPolicySourcePorts(
      client,
      scope,
      observe,
      copyPostgresPolicyMetadataCatalogues(options.catalogues),
      options.migrations,
    );
    await sources.tryMetadataGuard();
    const { records } = createMetadata();
    const originalActors: ReleaseEvaluationActorProvenance[] = [];
    for (const plan of graph.request.evaluations) {
      const request = {
        evaluationRequestId: plan.request.evaluationRequestId,
        definitionSha256: plan.requestSha256,
      };
      const owning = await observe(() =>
        readPostgresPolicyEvaluationJobForRequestOnClient(client, scope, request),
      );
      const job = owning?.job;
      if (!owning || job?.status !== "completed" || !job.snapshot || !job.result)
        throw new InvalidReleaseDecisionRecordError();
      const expected = {
        scope,
        request,
        job: { jobId: job.jobId, definitionSha256: job.definitionSha256 },
        snapshot: job.snapshot,
      };
      if (
        !isDeepStrictEqual(owning.request.candidate, graph.request.candidate) ||
        !isDeepStrictEqual(owning.request.policy, plan.request.policy)
      )
        throw new InvalidReleaseDecisionRecordError();
      const sealed = await readCompletePolicyEvaluationSnapshot(
        {
          findSnapshot: (identity) =>
            observe(() => readPostgresPolicySnapshotOnClient(client, identity)),
          readSnapshotPage: (identity, index) =>
            observe(() => readPostgresPolicySnapshotPageOnClient(client, identity, index)),
        },
        expected,
      );
      if (!sealed) throw new InvalidReleaseDecisionRecordError();
      const evaluation = await observe(() =>
        readPostgresPolicyEvaluationResultOnClient(client, scope, job.jobId, sealed.pageSet),
      );
      if (!evaluation) throw new InvalidReleaseDecisionRecordError();
      const actors = await readReleaseEvaluationActorProvenance(
        { expected, jobGraph: owning, ...sealed, evaluation, capturedAt, budget },
        records,
      );
      if (
        actors.evaluationActorState !== "complete" ||
        actors.evaluatorPrincipalIds.includes(receipt.principalId)
      )
        throw new InvalidReleaseDecisionRecordError();
      originalActors.push(actors);
    }
    return { ...admitted, originalActors };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
