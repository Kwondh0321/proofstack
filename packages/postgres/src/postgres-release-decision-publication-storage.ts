import { isDeepStrictEqual } from "node:util";
import { encodeReleaseDecisionDefinition, type ReleaseDecision } from "@proofstack/contracts";
import {
  buildReleaseDecisionOutboxIntent,
  InvalidReleaseDecisionRecordError,
  releaseDecisionPublicationRetryIntent,
  validateReleaseDecisionRecord,
} from "@proofstack/core";
import type { PoolClient } from "pg";

/** Internal storage step for a held, authorized READ COMMITTED transaction. No runtime grants. */
export async function storeReleaseDecisionAndIntentOnClient(
  client: Pick<PoolClient, "query">,
  input: Parameters<typeof validateReleaseDecisionRecord>[0],
): Promise<{ created: boolean; record: ReleaseDecision }> {
  const record = validateReleaseDecisionRecord(input);
  const { scope, schemaVersion: _schemaVersion, definitionSha256, ...definitionBody } = record;
  const definition = { scope, ...definitionBody };
  const canonical = Buffer.from(encodeReleaseDecisionDefinition({ scope, definition })).toString(
    "utf8",
  );
  const intent = buildReleaseDecisionOutboxIntent({ ...input, record });
  const context = await client.query<{ allowed: boolean }>(
    `SELECT public.proofstack_release_selection_scope() = $1::jsonb
      AND current_setting('transaction_isolation') = 'read committed' AS allowed`,
    [scope],
  );
  if (context.rows[0]?.allowed !== true) throw new InvalidReleaseDecisionRecordError();

  const inserted = await client.query(
    `WITH written AS (
       INSERT INTO public.proofstack_release_decisions
         (tenant_id,project_id,environment_id,decision_id,definition_sha256,
          input_id,input_sha256,canonical_utf8,record)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (tenant_id, decision_id) DO NOTHING
       RETURNING tenant_id
     )
     INSERT INTO public.proofstack_outbox
       (tenant_id,event_type,aggregate_type,aggregate_id,schema_version,payload,created_at)
     SELECT tenant_id,$10,$11,$4,$12,$13::jsonb,$14::timestamptz FROM written`,
    [
      scope.tenantId,
      scope.projectId,
      scope.environmentId,
      record.decisionId,
      definitionSha256,
      record.input.decisionInputRequestId,
      record.input.definitionSha256,
      canonical,
      record,
      intent.eventType,
      intent.aggregateType,
      intent.schemaVersion,
      intent.payload,
      intent.createdAt,
    ],
  );
  if (inserted.rowCount === 1) return { created: true, record };

  // A concurrent exact retry can become visible only to the next READ COMMITTED statement.
  const retained = await client.query<{ record: unknown; digest: string }>(
    `SELECT record, definition_sha256 AS digest FROM public.proofstack_release_decisions
     WHERE tenant_id=$1 AND project_id=$2 AND environment_id=$3 AND decision_id=$4`,
    [scope.tenantId, scope.projectId, scope.environmentId, record.decisionId],
  );
  const prior = retained.rows[0];
  if (retained.rows.length !== 1 || !prior) throw new InvalidReleaseDecisionRecordError();
  const expected = {
    scope,
    reference: { decisionId: record.decisionId, definitionSha256: prior.digest },
  };
  const original = validateReleaseDecisionRecord({ expected, record: prior.record });
  if (
    !isDeepStrictEqual(
      releaseDecisionPublicationRetryIntent(original),
      releaseDecisionPublicationRetryIntent(record),
    )
  )
    throw new InvalidReleaseDecisionRecordError();
  const originalIntent = buildReleaseDecisionOutboxIntent({ expected, record: original });
  const receipt = await client.query<{ exact: boolean }>(
    `SELECT (schema_version=$5 AND payload=$6::jsonb AND created_at=$7::timestamptz) AS exact
     FROM public.proofstack_outbox
     WHERE tenant_id=$1 AND event_type=$2 AND aggregate_type=$3 AND aggregate_id=$4`,
    [
      originalIntent.tenantId,
      originalIntent.eventType,
      originalIntent.aggregateType,
      originalIntent.aggregateId,
      originalIntent.schemaVersion,
      originalIntent.payload,
      originalIntent.createdAt,
    ],
  );
  if (receipt.rows.length !== 1 || receipt.rows[0]?.exact !== true)
    throw new InvalidReleaseDecisionRecordError();
  return { created: false, record: original };
}
