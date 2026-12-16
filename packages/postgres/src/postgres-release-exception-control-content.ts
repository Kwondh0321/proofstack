import { isDeepStrictEqual } from "node:util";
import {
  ARTIFACT_OBJECT_FORMAT_OVERHEAD_BYTES,
  MAX_ENCRYPTED_ARTIFACT_OBJECT_BYTES,
  type PolicyEvaluationArtifactReadDependencies,
  readPolicyEvaluationArtifact,
} from "@proofstack/artifacts";
import {
  type Capability,
  policyEvaluationTimestampOrderKey,
  type ReleaseDecisionControlObservation,
  ReleaseDecisionControlObservationSchema,
} from "@proofstack/contracts";
import { InvalidReleaseDecisionRecordError } from "@proofstack/core";
import { readReleaseMutationAuthentication } from "@proofstack/identity";
import type { Pool, PoolClient } from "pg";
import { readGuardedReleaseExceptionControlCatalogsOnClient } from "./postgres-release-exception-control-catalogs.js";
import { withExactReadCommittedScopeTransaction } from "./tenant-transaction.js";

type PublisherOptions = Parameters<typeof readGuardedReleaseExceptionControlCatalogsOnClient>[1];
type ControlCatalog = Awaited<
  ReturnType<typeof readGuardedReleaseExceptionControlCatalogsOnClient>
>["controlCatalogs"][number];
type ControlContent = ReleaseDecisionControlObservation["content"];
type SkippedReason = Extract<ControlContent, { state: "not_inspected" }>["reason"];

declare const captureBrand: unique symbol;
export interface ReleaseExceptionControlCapture {
  readonly [captureBrand]: true;
}
const captures = new WeakMap<
  ReleaseExceptionControlCapture,
  {
    readonly request: Pick<
      PublisherOptions,
      "authentication" | "budget" | "input" | "requestId" | "scope"
    >;
    readonly controls: ReadonlyMap<
      string,
      { reference: ControlCatalog["reference"]; content: ControlContent }
    >;
  }
>();

function occurrenceKey({ approval, controlIndex }: ControlCatalog): string {
  return `${approval.approvalId}:${approval.definitionSha256}:${controlIndex}`;
}

function mayReadControl(
  capabilities: readonly Capability[],
  reference: ControlCatalog["reference"],
) {
  return (
    capabilities.includes("artifact:read") &&
    (reference.classification !== "restricted" || capabilities.includes("artifact:read:restricted"))
  );
}

/** Discover controls from the owned graph, close the transaction, then inspect encrypted content. */
export async function captureReleaseExceptionControlContent(
  pool: Pick<Pool, "connect">,
  options: PublisherOptions,
  sources: PolicyEvaluationArtifactReadDependencies & { readonly maxObjectBytes: number },
): Promise<ReleaseExceptionControlCapture> {
  const { authentication, budget, requestId } = options;
  const { principal, scope } = readReleaseMutationAuthentication(authentication, {
    scope: options.scope,
    requestId,
    operation: "publish_decision",
  });
  const { maxObjectBytes } = sources;
  if (!Number.isSafeInteger(maxObjectBytes) || maxObjectBytes < 0)
    throw new InvalidReleaseDecisionRecordError();
  const request = {
    authentication,
    budget,
    input: structuredClone(options.input),
    requestId,
    scope,
  };
  try {
    const discovery = await withExactReadCommittedScopeTransaction(pool, scope, (client) =>
      readGuardedReleaseExceptionControlCatalogsOnClient(client, { ...options, ...request }),
    );
    const approvals = new Map(
      discovery.approvals.flatMap(({ exceptions }) =>
        exceptions.records.map((record) => [record.approvalId, record] as const),
      ),
    );
    const cut = policyEvaluationTimestampOrderKey(discovery.capturedAt);
    const inactive = new Set<string>();
    for (const { exceptions } of discovery.approvals) {
      for (const revocation of exceptions.revocations)
        if (policyEvaluationTimestampOrderKey(revocation.occurredAt) <= cut)
          inactive.add(revocation.approval.approvalId);
      for (const record of exceptions.records)
        if (record.supersedes && policyEvaluationTimestampOrderKey(record.recordedAt) <= cut)
          inactive.add(record.supersedes.approvalId);
    }
    let remainingBytes = maxObjectBytes;
    const controls = new Map<
      string,
      { reference: ControlCatalog["reference"]; content: ControlContent }
    >();
    for (const occurrence of discovery.controlCatalogs) {
      const { reference, approval, underGuards } = occurrence;
      const original = approvals.get(approval.approvalId);
      if (original?.definitionSha256 !== approval.definitionSha256)
        throw new InvalidReleaseDecisionRecordError();
      const key = occurrenceKey(occurrence);
      if (controls.has(key)) throw new InvalidReleaseDecisionRecordError();
      const expectedBytes = reference.sizeBytes + ARTIFACT_OBJECT_FORMAT_OVERHEAD_BYTES;
      let reason: SkippedReason | undefined;
      if (original.action !== "approve") reason = "action_not_approval";
      else if (
        inactive.has(approval.approvalId) ||
        policyEvaluationTimestampOrderKey(original.recordedAt) > cut ||
        policyEvaluationTimestampOrderKey(original.expiresAt) <= cut
      )
        reason = "approval_inactive";
      else if (
        !mayReadControl(principal.capabilities, reference) ||
        !mayReadControl(discovery.publisherArtifactCapabilities, reference)
      )
        reason = "authorization_unavailable";
      else if (
        underGuards.state !== "observed" ||
        expectedBytes > remainingBytes ||
        expectedBytes > MAX_ENCRYPTED_ARTIFACT_OBJECT_BYTES
      )
        reason = "acquisition_unavailable";

      let content: ControlContent;
      if (reason) content = { state: "not_inspected", reason };
      else {
        budget.observe({ kind: "exception_control_content_attempt", approval, reference });
        // Reserve the complete encrypted size before touching external storage, including failures.
        remainingBytes -= expectedBytes;
        const inspection = await readPolicyEvaluationArtifact(
          {
            scope,
            principal,
            reference,
            evaluationTime: sources.clock.now().toISOString(),
            maxReadBytes: expectedBytes,
          },
          {
            ...sources,
            catalog: {
              async find(ownedScope, artifactId) {
                const entry = await sources.catalog.find(ownedScope, artifactId);
                budget.observe(entry, "metadata", entry ? 2 : 1);
                return entry;
              },
            },
          },
        );
        const { startedAt, completedAt, catalog, observation } = inspection;
        content = { state: "captured", startedAt, completedAt, catalog, observation };
        budget.observe(inspection);
      }
      controls.set(key, { reference, content });
    }
    const capture = Object.freeze({}) as ReleaseExceptionControlCapture;
    captures.set(capture, { request, controls });
    return capture;
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}

/** Rebind owned content to newly guarded occurrences. Missing or changed evidence can still hold. */
export async function readReleaseExceptionControlObservationsOnClient(
  client: PoolClient,
  options: PublisherOptions,
  capture: ReleaseExceptionControlCapture,
) {
  const { budget } = options;
  const captured = captures.get(capture);
  if (
    !captured ||
    captured.request.authentication !== options.authentication ||
    captured.request.budget !== budget ||
    captured.request.requestId !== options.requestId ||
    !isDeepStrictEqual(captured.request.input, options.input) ||
    !isDeepStrictEqual(captured.request.scope, options.scope)
  )
    throw new InvalidReleaseDecisionRecordError();

  try {
    const admitted = await readGuardedReleaseExceptionControlCatalogsOnClient(client, options);
    const cut = policyEvaluationTimestampOrderKey(admitted.capturedAt);
    const controls = admitted.controlCatalogs.map((occurrence) => {
      const previous = captured.controls.get(occurrenceKey(occurrence));
      let content: ControlContent =
        previous && isDeepStrictEqual(previous.reference, occurrence.reference)
          ? previous.content
          : { state: "not_inspected", reason: "acquisition_unavailable" };
      if (
        content.state === "captured" &&
        policyEvaluationTimestampOrderKey(content.completedAt) > cut
      )
        throw new InvalidReleaseDecisionRecordError();
      if (
        content.state === "captured" &&
        !mayReadControl(admitted.publisherArtifactCapabilities, occurrence.reference)
      )
        content = { state: "not_inspected", reason: "authorization_unavailable" };
      const observation = ReleaseDecisionControlObservationSchema.parse({ ...occurrence, content });
      budget.observe(observation);
      return observation;
    });
    return { ...admitted, controls };
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
