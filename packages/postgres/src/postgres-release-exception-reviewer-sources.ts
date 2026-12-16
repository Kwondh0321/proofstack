import { isDeepStrictEqual } from "node:util";
import type {
  EvidenceScope,
  ReleaseApprovalReviewerReceipt,
  ReleaseDecisionCredentialObservation,
  ReleaseDecisionIdentityObservation,
} from "@proofstack/contracts";
import {
  InvalidReleaseDecisionRecordError,
  type ReleaseDecisionVerificationBudget,
} from "@proofstack/core";
import type { PoolClient } from "pg";
import {
  type ReleaseOidcSourceKind,
  readPostgresReleaseOidcBindingOnClient,
  readPostgresReleaseOidcSessionOnClient,
  tryPostgresReleaseOidcSourceGuardOnClient,
} from "./postgres-release-oidc-sources.js";

/** Retain the original OIDC session and its current owning binding for each exception review. */
export async function readReleaseExceptionReviewerSourcesOnClient(
  client: Pick<PoolClient, "query">,
  scope: EvidenceScope,
  receipts: readonly ReleaseApprovalReviewerReceipt[],
  budget: ReleaseDecisionVerificationBudget,
) {
  try {
    budget.snapshot();
    const principals = new Map<string, string>();
    for (const { credentialId, principalId } of receipts) {
      const previous = principals.get(credentialId);
      if (previous !== undefined && previous !== principalId)
        throw new InvalidReleaseDecisionRecordError();
      principals.set(credentialId, principalId);
    }
    const guard = async (kind: ReleaseOidcSourceKind, id: string) => {
      const acquired = await tryPostgresReleaseOidcSourceGuardOnClient(client, kind, id);
      budget.observe({ kind, id, acquired });
      if (!acquired) throw new InvalidReleaseDecisionRecordError();
    };
    const sessionIds = [...principals.keys()].sort();
    for (const id of sessionIds) await guard("oidc_session", id);
    const sessions = new Map<
      string,
      Awaited<ReturnType<typeof readPostgresReleaseOidcSessionOnClient>>
    >();
    const bindings = new Set<string>();
    for (const id of sessionIds) {
      const session = await readPostgresReleaseOidcSessionOnClient(client, scope, id, budget);
      if (session && session.principalId !== principals.get(id))
        throw new InvalidReleaseDecisionRecordError();
      sessions.set(id, session);
      if (session) bindings.add(session.bindingId);
    }
    for (const id of [...bindings].sort()) await guard("oidc_binding", id);
    const grants = new Map<string, ReleaseDecisionIdentityObservation>();
    const observations: {
      credential: ReleaseDecisionCredentialObservation;
      grant: ReleaseDecisionIdentityObservation | null;
    }[] = [];
    for (const [credentialId, first] of sessions) {
      const principalId = principals.get(credentialId);
      if (!principalId) throw new InvalidReleaseDecisionRecordError();
      const reference = { kind: "oidc_session" as const, credentialId, principalId };
      if (!first) {
        observations.push({ credential: { state: "missing", reference }, grant: null });
        continue;
      }
      // Session metadata joins the binding owner. Re-read after both sources are guarded.
      const session = await readPostgresReleaseOidcSessionOnClient(
        client,
        scope,
        credentialId,
        budget,
      );
      if (!session || !isDeepStrictEqual(first, session))
        throw new InvalidReleaseDecisionRecordError();
      const identity = { kind: "oidc_binding" as const, bindingId: session.bindingId, principalId };
      let grant = grants.get(session.bindingId);
      if (!grant) {
        const record = await readPostgresReleaseOidcBindingOnClient(
          client,
          scope,
          session.bindingId,
          budget,
        );
        grant = record
          ? { state: "observed", reference: record.identity, record }
          : { state: "missing", reference: identity };
        grants.set(session.bindingId, grant);
      }
      if (!isDeepStrictEqual(grant.reference, identity))
        throw new InvalidReleaseDecisionRecordError();
      observations.push({ credential: { state: "observed", reference, record: session }, grant });
    }
    return observations;
  } catch (cause) {
    return budget.rejectSourceRead(cause);
  }
}
