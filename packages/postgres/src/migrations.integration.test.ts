import {
  CapabilitySchema,
  EVIDENCE_SCHEMA_VERSION,
  type EvidenceRecord,
  WORKLOAD_DELEGABLE_CAPABILITIES,
} from "@proofstack/contracts";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertMigrationsCurrent, migrateDatabase } from "./migration-runner.js";

const { PROOFSTACK_TEST_DATABASE_URL: databaseUrl } = process.env;
if (!databaseUrl) {
  throw new Error("PROOFSTACK_TEST_DATABASE_URL is required for PostgreSQL integration tests");
}

const pool = new Pool({ connectionString: databaseUrl, max: 4 });
const runtimeRole = "proofstack_test_runtime";
const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const startedAt = "2026-08-28T02:59:59.000Z";

function evidence(eventId: string, overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    attributes: {},
    contentReferences: [],
    eventId,
    extensions: {},
    kind: "agent.run",
    name: "integration-agent",
    source: {
      sdkName: "@proofstack/sdk",
      sdkVersion: "0.0.0",
      serviceName: "integration-agent",
    },
    spanId: "00f067aa0ba902b7",
    startedAt,
    status: "ok",
    traceId,
    ...overrides,
  };
}

function insertValues(tenantId: string, record: EvidenceRecord): readonly unknown[] {
  return [
    tenantId,
    "prj_local",
    "env_local",
    record.eventId,
    record.traceId,
    record.spanId,
    record.parentSpanId ?? null,
    record.startedAt,
    record.sequence ?? 0,
    "2026-08-28T03:00:00.000Z",
    EVIDENCE_SCHEMA_VERSION,
    JSON.stringify(record),
  ];
}

const INSERT_EVIDENCE_SQL = `
  INSERT INTO public.proofstack_evidence_events (
    tenant_id,
    project_id,
    environment_id,
    event_id,
    trace_id,
    span_id,
    parent_span_id,
    started_at,
    sequence,
    received_at,
    schema_version,
    evidence
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
`;

async function asRuntime<Row extends QueryResultRow = QueryResultRow>(
  tenantId: string | undefined,
  query: (client: PoolClient) => Promise<QueryResult<Row>>,
): Promise<QueryResult<Row>> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${runtimeRole}`);
    if (tenantId) {
      await client.query("SELECT set_config('proofstack.tenant_id', $1, true)", [tenantId]);
    }
    const result = await query(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  const database = await pool.query<{ current_database: string }>("SELECT current_database()");
  expect(database.rows[0]?.current_database).toBe("proofstack_test");

  await pool.query(`
    DO $$
    BEGIN
      CREATE ROLE ${runtimeRole} LOGIN PASSWORD 'proofstack_test_runtime';
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END
    $$
  `);
});

afterAll(async () => {
  await pool.end();
});

describe("PostgreSQL evidence schema", () => {
  it("migrates atomically and enforces append-only tenant isolation", async () => {
    const firstMigration = await migrateDatabase(pool);
    const expectedMigrations = [
      "0001_evidence_store",
      "0002_outbox_delivery",
      "0003_leased_consumer_receipts",
      "0004_workload_identity",
      "0005_oidc_browser_identity",
      "0006_repair_oidc_transaction_format",
      "0007_saturate_api_key_use_count",
      "0008_artifact_capabilities",
      "0009_artifact_catalog",
      "0010_force_identity_tenant_rls",
      "0011_dataset_capabilities",
      "0012_pin_evidence_event_collation",
      "0013_regression_catalog",
      "0014_recorded_interaction_fixtures",
      "0015_expand_artifact_tombstone_trigger",
      "0016_durable_replay_definitions",
      "0017_durable_replay_job_ledger",
      "0018_replay_job_control_authority",
      "0019_replay_worker_lease_authority",
      "0020_audited_replay_attempt_transitions",
      "0021_replay_worker_completion_authority",
      "0022_replay_worker_cancellation_acknowledgement",
      "0023_replay_estimated_budget_measurement",
      "0024_replay_budget_work_boundary_kinds",
      "0025_replay_worker_budget_reservation_authority",
      "0026_replay_worker_budget_reconciliation_authority",
      "0027_replay_worker_execution_observation_authority",
      "0028_replay_worker_usage_observation_authority",
      "0029_normalize_replay_retry_policy",
      "0030_reconcile_expired_replay_leases",
      "0031_enforce_replay_reclaim_deadlines",
      "0032_record_replay_subprocess_isolation",
      "0033_prioritize_replay_cancellation_over_budget",
      "0034_replay_job_snapshot_authority",
      "0035_invalidate_restored_replay_leases",
      "0036_evaluation_management_capability",
      "0037_evaluation_graph_registry",
      "0038_align_evaluation_execution_authority",
      "0039_ignore_evaluation_selectors_in_lineage",
      "0040_model_assurance_capabilities",
      "0041_model_assurance_graph",
      "0042_comparison_capabilities",
      "0043_comparison_graph",
      "0044_source_reviewer_qualifications",
      "0045_release_candidate_graph",
      "0046_policy_author_capabilities",
      "0047_release_policy_graph",
      "0048_allow_policy_withdrawal",
      "0049_align_policy_lifecycle_reason_bounds",
      "0050_policy_evaluation_source_locks",
      "0051_artifact_timestamp_integrity",
      "0052_policy_evaluation_metadata_barrier",
      "0053_model_assurance_scalar_integrity",
      "0054_policy_evaluation_capabilities",
      "0055_policy_evaluation_job_ledger",
      "0056_policy_evaluation_exact_history_reads",
      "0057_policy_evaluation_io_admission",
      "0058_policy_evaluation_snapshot_storage",
      "0059_policy_evaluation_computation_admission",
      "0060_policy_evaluation_result_storage",
      "0061_policy_acquisition_allowances",
      "0062_release_authority_capabilities",
      "0063_policy_evaluation_request_job_reader",
      "0064_release_oidc_source_locks",
      "0065_release_policy_selection_storage",
      "0066_release_reviewer_authority_storage",
      "0067_release_approval_storage",
      "0068_release_service_credentials",
      "0069_release_decision_input_storage",
      "0070_release_decision_request_reservations",
      "0071_authenticated_release_selection_publication",
      "0072_qualify_installer_role_catalogs",
      "0073_authenticated_release_reviewer_publication",
      "0074_release_decision_history",
    ];
    expect(firstMigration.appliedIds).toEqual(expectedMigrations);
    expect(firstMigration.newlyAppliedIds).toEqual(
      firstMigration.newlyAppliedIds.length === 0
        ? []
        : expectedMigrations.slice(-firstMigration.newlyAppliedIds.length),
    );
    await expect(assertMigrationsCurrent(pool)).resolves.toBeUndefined();

    const selectorSafeLineage = await pool.query<{
      readonly parent_definition_sha256: string | null;
      readonly parent_record_id: string;
      readonly parent_record_kind: string;
    }>(`
      SELECT parent_record_kind, parent_record_id, parent_definition_sha256
      FROM public.proofstack_evaluation_record_references(
        'oracle_spec',
        'orv_reference_v1',
        jsonb_build_object(
          'oracleVersionId', 'orv_reference_v1',
          'qualificationFixtureSet', jsonb_build_object(
            'fixtureSetVersionId', 'qfv_reference_v1',
            'definitionSha256', repeat('a', 64)
          ),
          'supportedCriteria', jsonb_build_array(jsonb_build_object(
            'criterionSetVersionId', 'csv_future_v1'
          ))
        )
      )
    `);
    expect(selectorSafeLineage.rows).toEqual([
      {
        parent_definition_sha256: "a".repeat(64),
        parent_record_id: "qfv_reference_v1",
        parent_record_kind: "qualification_fixture_set",
      },
    ]);

    const idOnlyResultLineage = await pool.query<{
      readonly parent_definition_sha256: string | null;
      readonly parent_record_id: string;
      readonly parent_record_kind: string;
    }>(`
      SELECT parent_record_kind, parent_record_id, parent_definition_sha256
      FROM public.proofstack_evaluation_record_references(
        'evaluation_run_result',
        'evs_reference',
        jsonb_build_object(
          'resultId', 'evs_reference',
          'evaluationRunId', 'evr_reference',
          'observations', jsonb_build_array(jsonb_build_object(
            'observationId', 'obs_reference',
            'definitionSha256', repeat('b', 64)
          ))
        )
      )
    `);
    expect(idOnlyResultLineage.rows).toEqual([
      {
        parent_definition_sha256: null,
        parent_record_id: "evr_reference",
        parent_record_kind: "evaluation_run",
      },
      {
        parent_definition_sha256: "b".repeat(64),
        parent_record_id: "obs_reference",
        parent_record_kind: "raw_observation",
      },
    ]);

    const assuranceLineage = await pool.query<{
      readonly parent_definition_sha256: string;
      readonly parent_record_id: string;
      readonly parent_record_kind: string;
    }>(`
      SELECT parent_record_kind, parent_record_id, parent_definition_sha256
      FROM public.proofstack_model_assurance_record_references(
        'model_assurance_assessment',
        'maa_reference',
        jsonb_build_object(
          'assessmentExtensionId', 'maa_reference',
          'baseAssessment', jsonb_build_object(
            'assessmentId', 'asm_reference',
            'definitionSha256', repeat('c', 64)
          ),
          'blindedPlan', jsonb_build_object(
            'blindedPlanVersionId', 'bpv_reference',
            'definitionSha256', repeat('d', 64)
          ),
          'nonModelEvidence', jsonb_build_object(
            'oracles', jsonb_build_array(jsonb_build_object(
              'oracleVersionId', 'orv_reference',
              'definitionSha256', repeat('e', 64)
            ))
          )
        )
      )
    `);
    expect(assuranceLineage.rows).toEqual([
      {
        parent_definition_sha256: "c".repeat(64),
        parent_record_id: "asm_reference",
        parent_record_kind: "assessment",
      },
      {
        parent_definition_sha256: "d".repeat(64),
        parent_record_id: "bpv_reference",
        parent_record_kind: "blinded_evaluation_plan",
      },
      {
        parent_definition_sha256: "e".repeat(64),
        parent_record_id: "orv_reference",
        parent_record_kind: "oracle_spec",
      },
    ]);

    const assurancePartitions = await pool.query<{
      readonly partition_count: number;
      readonly protected_count: number;
    }>(`
      SELECT
        count(*)::integer AS partition_count,
        count(*) FILTER (WHERE child.relrowsecurity AND child.relforcerowsecurity)::integer
          AS protected_count
      FROM pg_inherits
      JOIN pg_class AS parent ON parent.oid = pg_inherits.inhparent
      JOIN pg_class AS child ON child.oid = pg_inherits.inhrelid
      WHERE parent.relname = 'proofstack_model_assurance_records'
    `);
    expect(assurancePartitions.rows).toEqual([{ partition_count: 13, protected_count: 13 }]);
    const assuranceFunctions = await pool.query<{ readonly present: boolean }>(`
      SELECT every(to_regprocedure(signature) IS NOT NULL) AS present
      FROM unnest(ARRAY[
        'public.proofstack_insert_model_assurance_record(jsonb)',
        'public.proofstack_publish_model_assurance_control_record(jsonb)',
        'public.proofstack_publish_model_assurance_execution_record(jsonb)',
        'public.proofstack_publish_model_assurance_human_review_record(jsonb)'
      ]) AS required(signature)
    `);
    expect(assuranceFunctions.rows).toEqual([{ present: true }]);

    const comparisonLineage = await pool.query<{
      readonly edge_position: number;
      readonly parent_definition_sha256: string;
      readonly parent_record_id: string;
      readonly parent_record_kind: string;
    }>(`
      SELECT edge_position, parent_record_kind, parent_record_id,
        parent_definition_sha256
      FROM public.proofstack_comparison_record_references(
        'comparison_result',
        jsonb_build_object(
          'comparison', jsonb_build_object(
            'comparisonVersionId', 'cmp_reference_v1',
            'definitionSha256', repeat('a', 64)
          ),
          'baselineSnapshot', jsonb_build_object(
            'snapshotId', 'csp_reference_baseline',
            'definitionSha256', repeat('b', 64)
          ),
          'candidateSnapshot', jsonb_build_object(
            'snapshotId', 'csp_reference_candidate',
            'definitionSha256', repeat('c', 64)
          )
        )
      )
    `);
    expect(comparisonLineage.rows).toEqual([
      {
        edge_position: 0,
        parent_definition_sha256: "a".repeat(64),
        parent_record_id: "cmp_reference_v1",
        parent_record_kind: "comparison_definition",
      },
      {
        edge_position: 1,
        parent_definition_sha256: "b".repeat(64),
        parent_record_id: "csp_reference_baseline",
        parent_record_kind: "comparison_evidence_snapshot",
      },
      {
        edge_position: 2,
        parent_definition_sha256: "c".repeat(64),
        parent_record_id: "csp_reference_candidate",
        parent_record_kind: "comparison_evidence_snapshot",
      },
    ]);

    const comparisonPartitions = await pool.query<{
      readonly partition_count: number;
      readonly protected_count: number;
    }>(`
      SELECT
        count(*)::integer AS partition_count,
        count(*) FILTER (WHERE child.relrowsecurity AND child.relforcerowsecurity)::integer
          AS protected_count
      FROM pg_inherits
      JOIN pg_class AS parent ON parent.oid = pg_inherits.inhparent
      JOIN pg_class AS child ON child.oid = pg_inherits.inhrelid
      WHERE parent.relname = 'proofstack_comparison_records'
    `);
    expect(comparisonPartitions.rows).toEqual([{ partition_count: 3, protected_count: 3 }]);
    const comparisonFunctions = await pool.query<{ readonly present: boolean }>(`
      SELECT every(to_regprocedure(signature) IS NOT NULL) AS present
      FROM unnest(ARRAY[
        'public.proofstack_comparison_record_references(text,jsonb)',
        'public.proofstack_insert_comparison_record(jsonb)',
        'public.proofstack_publish_comparison_record(jsonb)'
      ]) AS required(signature)
    `);
    expect(comparisonFunctions.rows).toEqual([{ present: true }]);

    const releaseCandidateFunctions = await pool.query<{ readonly present: boolean }>(`
      SELECT every(to_regprocedure(signature) IS NOT NULL) AS present
      FROM unnest(ARRAY[
        'public.proofstack_insert_release_candidate(jsonb)',
        'public.proofstack_publish_release_candidate(jsonb)',
        'public.proofstack_release_candidate_intent_status(text,text,jsonb,timestamptz)',
        'public.proofstack_verify_release_candidate_body()',
        'public.proofstack_verify_release_candidate_lineage()'
      ]) AS required(signature)
    `);
    expect(releaseCandidateFunctions.rows).toEqual([{ present: true }]);

    const releasePolicyFunctions = await pool.query<{ readonly present: boolean }>(`
      SELECT every(to_regprocedure(signature) IS NOT NULL) AS present
      FROM unnest(ARRAY[
        'public.proofstack_insert_release_policy(jsonb)',
        'public.proofstack_insert_release_policy_lifecycle(jsonb)',
        'public.proofstack_publish_release_policy(jsonb)',
        'public.proofstack_publish_release_policy_lifecycle(jsonb)',
        'public.proofstack_release_policy_intent_status(text,text,jsonb,timestamptz)',
        'public.proofstack_release_policy_lifecycle_intent_status(text,text,jsonb,timestamptz)',
        'public.proofstack_verify_release_policy_graph()',
        'public.proofstack_verify_release_policy_lifecycle()'
      ]) AS required(signature)
    `);
    expect(releasePolicyFunctions.rows).toEqual([{ present: true }]);

    const normalizedRetryColumns = await pool.query<{
      readonly column_name: string;
      readonly is_generated: string;
      readonly is_nullable: string;
    }>(`
      SELECT column_name, is_generated, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'proofstack_replay_plans'
        AND column_name LIKE 'retry_%'
      ORDER BY column_name
    `);
    expect(normalizedRetryColumns.rows).toEqual([
      { column_name: "retry_automatic", is_generated: "NEVER", is_nullable: "NO" },
      {
        column_name: "retry_backoff_delay_milliseconds",
        is_generated: "ALWAYS",
        is_nullable: "YES",
      },
      {
        column_name: "retry_backoff_initial_delay_milliseconds",
        is_generated: "ALWAYS",
        is_nullable: "YES",
      },
      { column_name: "retry_backoff_kind", is_generated: "ALWAYS", is_nullable: "NO" },
      {
        column_name: "retry_backoff_maximum_delay_milliseconds",
        is_generated: "ALWAYS",
        is_nullable: "YES",
      },
      {
        column_name: "retry_backoff_multiplier",
        is_generated: "ALWAYS",
        is_nullable: "YES",
      },
      {
        column_name: "retry_boundary_rate_limited",
        is_generated: "ALWAYS",
        is_nullable: "NO",
      },
      {
        column_name: "retry_boundary_temporarily_unavailable",
        is_generated: "ALWAYS",
        is_nullable: "NO",
      },
      {
        column_name: "retry_idempotency_requirement",
        is_generated: "ALWAYS",
        is_nullable: "NO",
      },
      { column_name: "retry_max_attempts", is_generated: "NEVER", is_nullable: "NO" },
      {
        column_name: "retry_per_attempt_timeout_milliseconds",
        is_generated: "NEVER",
        is_nullable: "NO",
      },
      {
        column_name: "retry_target_process_interrupted",
        is_generated: "ALWAYS",
        is_nullable: "NO",
      },
      {
        column_name: "retry_target_temporary_failure",
        is_generated: "ALWAYS",
        is_nullable: "NO",
      },
      {
        column_name: "retry_total_deadline_milliseconds",
        is_generated: "NEVER",
        is_nullable: "NO",
      },
    ]);

    const traceOrderIndex = await pool.query<{
      readonly collation_name: string;
      readonly collation_schema: string;
      readonly ready: boolean;
      readonly valid: boolean;
    }>(`
      SELECT
        selected_collation.collname AS collation_name,
        selected_collation_namespace.nspname AS collation_schema,
        index_metadata.indisready AS ready,
        index_metadata.indisvalid AS valid
      FROM pg_index AS index_metadata
      CROSS JOIN LATERAL
        unnest(index_metadata.indcollation::oid[]) WITH ORDINALITY
          AS index_key(collation_oid, key_position)
      JOIN pg_collation AS selected_collation
        ON selected_collation.oid = index_key.collation_oid
      JOIN pg_namespace AS selected_collation_namespace
        ON selected_collation_namespace.oid = selected_collation.collnamespace
      WHERE index_metadata.indexrelid =
        'public.proofstack_evidence_trace_order_idx'::regclass
        AND index_key.key_position = 7
    `);
    expect(traceOrderIndex.rows).toEqual([
      {
        collation_name: "C",
        collation_schema: "pg_catalog",
        ready: true,
        valid: true,
      },
    ]);

    const platformCapabilities = await pool.query<{
      readonly datasetManagementWorkload: boolean;
      readonly datasetReadWorkload: boolean;
      readonly datasetUser: boolean;
      readonly restrictedWorkload: boolean;
      readonly userLifecycle: boolean;
      readonly workloadTransfer: boolean;
    }>(`
      SELECT
        public.proofstack_valid_workload_capabilities(
          ARRAY['artifact:write', 'artifact:read']::text[]
        ) AS "workloadTransfer",
        public.proofstack_valid_workload_capabilities(
          ARRAY['artifact:read:restricted']::text[]
        ) AS "restrictedWorkload",
        public.proofstack_valid_workload_capabilities(
          ARRAY['dataset:read']::text[]
        ) AS "datasetReadWorkload",
        public.proofstack_valid_workload_capabilities(
          ARRAY['dataset:manage']::text[]
        ) AS "datasetManagementWorkload",
        public.proofstack_valid_user_capabilities(
          ARRAY[
            'artifact:write',
            'artifact:read',
            'artifact:read:restricted',
            'artifact:delete'
          ]::text[]
        ) AS "userLifecycle",
        public.proofstack_valid_user_capabilities(
          ARRAY['dataset:read', 'dataset:manage']::text[]
        ) AS "datasetUser"
    `);
    expect(platformCapabilities.rows[0]).toEqual({
      datasetManagementWorkload: false,
      datasetReadWorkload: true,
      datasetUser: true,
      restrictedWorkload: false,
      userLifecycle: true,
      workloadTransfer: true,
    });

    const capabilityParity = await pool.query<{
      readonly allUserCapabilities: boolean;
      readonly allWorkloadCapabilities: boolean;
      readonly evaluationHumanReviewWorkload: boolean;
      readonly evaluationManagementWorkload: boolean;
      readonly evaluationModelRunWorkload: boolean;
      readonly comparisonManagementWorkload: boolean;
      readonly comparisonReadWorkload: boolean;
      readonly policyAuthorWorkload: boolean;
      readonly policyExecutionWorkload: boolean;
      readonly policyCancellationWorkload: boolean;
      readonly policyManageUser: boolean;
      readonly policyReadWorkload: boolean;
      readonly replayManagementWorkload: boolean;
    }>(
      `
        SELECT
          public.proofstack_valid_user_capabilities($1::text[]) AS "allUserCapabilities",
          public.proofstack_valid_workload_capabilities($2::text[])
            AS "allWorkloadCapabilities",
          public.proofstack_valid_workload_capabilities(
            ARRAY['evaluation:manage']::text[]
          ) AS "evaluationManagementWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['evaluation:model:run']::text[]
          ) AS "evaluationModelRunWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['evaluation:human:review']::text[]
          ) AS "evaluationHumanReviewWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['comparison:read']::text[]
          ) AS "comparisonReadWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['comparison:manage']::text[]
          ) AS "comparisonManagementWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['policy:read']::text[]
          ) AS "policyReadWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['policy:author']::text[]
          ) AS "policyAuthorWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['policy:evaluation:execute']::text[]
          ) AS "policyExecutionWorkload",
          public.proofstack_valid_workload_capabilities(
            ARRAY['policy:evaluation:cancel']::text[]
          ) AS "policyCancellationWorkload",
          public.proofstack_valid_user_capabilities(
            ARRAY['policy:manage']::text[]
          ) AS "policyManageUser",
          public.proofstack_valid_workload_capabilities(
            ARRAY['replay:manage']::text[]
          ) AS "replayManagementWorkload"
      `,
      [CapabilitySchema.options, WORKLOAD_DELEGABLE_CAPABILITIES],
    );
    expect(capabilityParity.rows[0]).toEqual({
      allUserCapabilities: true,
      allWorkloadCapabilities: true,
      comparisonManagementWorkload: false,
      comparisonReadWorkload: true,
      evaluationHumanReviewWorkload: false,
      evaluationManagementWorkload: false,
      evaluationModelRunWorkload: true,
      policyAuthorWorkload: false,
      policyExecutionWorkload: false,
      policyCancellationWorkload: true,
      policyManageUser: false,
      policyReadWorkload: true,
      replayManagementWorkload: false,
    });

    const releaseCapabilities = [
      "approval:authority:manage",
      "release:decision:publish",
      "release:selection:manage",
    ];
    const releaseParity = await pool.query<{
      capability: string;
      user_allowed: boolean;
      workload_allowed: boolean;
    }>(
      `
      SELECT capability,
        public.proofstack_valid_user_capabilities(ARRAY[capability]::text[]) AS user_allowed,
        public.proofstack_valid_workload_capabilities(ARRAY[capability]::text[]) AS workload_allowed
      FROM unnest($1::text[]) AS capabilities(capability)
      ORDER BY capability COLLATE "C"
    `,
      [releaseCapabilities],
    );
    expect(releaseParity.rows).toEqual(
      releaseCapabilities.map((capability) => ({
        capability,
        user_allowed: true,
        workload_allowed: false,
      })),
    );

    await pool.query(`GRANT USAGE ON SCHEMA public TO ${runtimeRole}`);
    await pool.query(`GRANT SELECT, INSERT ON public.proofstack_evidence_events TO ${runtimeRole}`);

    const security = await pool.query<{
      readonly relforcerowsecurity: boolean;
      readonly relrowsecurity: boolean;
    }>(`
      SELECT relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE oid = 'public.proofstack_evidence_events'::regclass
    `);
    expect(security.rows[0]).toEqual({ relforcerowsecurity: true, relrowsecurity: true });

    const policies = await pool.query<{ readonly policyname: string }>(`
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'proofstack_evidence_events'
      ORDER BY policyname
    `);
    expect(policies.rows.map(({ policyname }) => policyname)).toEqual([
      "proofstack_evidence_tenant_insert",
      "proofstack_evidence_tenant_select",
    ]);

    const eventId = "evt_integration_001";
    const alphaEvidence = evidence(eventId);

    await expect(
      asRuntime(undefined, (client) =>
        client.query(INSERT_EVIDENCE_SQL, [...insertValues("ten_alpha", alphaEvidence)]),
      ),
    ).rejects.toMatchObject({ code: "42501" });

    await asRuntime("ten_alpha", (client) =>
      client.query(INSERT_EVIDENCE_SQL, [...insertValues("ten_alpha", alphaEvidence)]),
    );

    const withoutTenant = await asRuntime(undefined, (client) =>
      client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM proofstack_evidence_events",
      ),
    );
    expect(withoutTenant.rows[0]?.count).toBe("0");

    const alphaRows = await asRuntime("ten_alpha", (client) =>
      client.query<{ tenant_id: string }>(
        "SELECT tenant_id FROM proofstack_evidence_events ORDER BY event_id",
      ),
    );
    expect(alphaRows.rows).toEqual([{ tenant_id: "ten_alpha" }]);

    const betaRows = await asRuntime("ten_beta", (client) =>
      client.query<{ tenant_id: string }>("SELECT tenant_id FROM proofstack_evidence_events"),
    );
    expect(betaRows.rows).toEqual([]);

    await expect(
      asRuntime("ten_beta", (client) =>
        client.query(INSERT_EVIDENCE_SQL, [...insertValues("ten_alpha", alphaEvidence)]),
      ),
    ).rejects.toMatchObject({ code: "42501" });

    await asRuntime("ten_beta", (client) =>
      client.query(INSERT_EVIDENCE_SQL, [...insertValues("ten_beta", alphaEvidence)]),
    );

    const mismatched = evidence("evt_integration_002");
    const mismatchedValues = [...insertValues("ten_alpha", mismatched)];
    mismatchedValues[4] = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await expect(
      asRuntime("ten_alpha", (client) => client.query(INSERT_EVIDENCE_SQL, mismatchedValues)),
    ).rejects.toMatchObject({ code: "23514" });

    await expect(
      pool.query(
        "UPDATE proofstack_evidence_events SET received_at = clock_timestamp() WHERE tenant_id = 'ten_alpha'",
      ),
    ).rejects.toMatchObject({ code: "55000" });

    const tenantTables = await pool.query<{
      readonly relforcerowsecurity: boolean;
      readonly relname: string;
      readonly relrowsecurity: boolean;
    }>(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN (
        'proofstack_outbox',
        'proofstack_projection_cursors',
        'proofstack_consumer_receipts'
      )
      ORDER BY relname
    `);
    expect(tenantTables.rows).toEqual([
      {
        relforcerowsecurity: true,
        relname: "proofstack_consumer_receipts",
        relrowsecurity: true,
      },
      {
        relforcerowsecurity: true,
        relname: "proofstack_outbox",
        relrowsecurity: true,
      },
      {
        relforcerowsecurity: true,
        relname: "proofstack_projection_cursors",
        relrowsecurity: true,
      },
    ]);

    const outbox = await pool.query<{ readonly outbox_id: string }>(`
      INSERT INTO proofstack_outbox (
        tenant_id,
        event_type,
        aggregate_type,
        aggregate_id,
        schema_version,
        payload,
        created_at
      ) VALUES (
        'ten_migration',
        'evidence.appended',
        'evidence',
        'evt_migration_outbox',
        '0.1',
        '{"eventId":"evt_migration_outbox"}'::jsonb,
        clock_timestamp()
      )
      RETURNING outbox_id::text
    `);
    await expect(
      pool.query("UPDATE proofstack_outbox SET payload = '{}' WHERE outbox_id = $1", [
        outbox.rows[0]?.outbox_id,
      ]),
    ).rejects.toMatchObject({ code: "55000" });

    await pool.query(`
      INSERT INTO proofstack_projection_cursors (
        tenant_id,
        consumer_name,
        last_outbox_id
      ) VALUES ('ten_migration', 'trace.projector', 10)
    `);
    await pool.query(`
      UPDATE proofstack_projection_cursors
      SET last_outbox_id = 11
      WHERE tenant_id = 'ten_migration' AND consumer_name = 'trace.projector'
    `);
    await expect(
      pool.query(`
        UPDATE proofstack_projection_cursors
        SET last_outbox_id = 9
        WHERE tenant_id = 'ten_migration' AND consumer_name = 'trace.projector'
      `),
    ).rejects.toMatchObject({ code: "55000" });

    await pool.query(`
      INSERT INTO proofstack_consumer_receipts (
        tenant_id,
        consumer_name,
        message_id,
        payload_sha256,
        state,
        created_at,
        available_at,
        attempt_count,
        completed_at
      ) VALUES (
        'ten_migration',
        'trace.projector',
        'message-001',
        '${"a".repeat(64)}',
        'completed',
        '2026-08-28T03:00:00.000Z',
        '2026-08-28T03:00:00.000Z',
        1,
        '2026-08-28T03:00:00.000Z'
      )
    `);
    await expect(
      pool.query(`
        UPDATE proofstack_consumer_receipts
        SET state = 'processing',
            completed_at = NULL,
            lease_token = '10000000-0000-4000-8000-000000000001',
            lease_owner = 'wrk_illegal',
            lease_expires_at = clock_timestamp() + interval '1 minute',
            attempt_count = 2
        WHERE tenant_id = 'ten_migration' AND consumer_name = 'trace.projector'
      `),
    ).rejects.toMatchObject({ code: "55000" });
    await expect(
      pool.query(`
        DELETE FROM proofstack_consumer_receipts
        WHERE tenant_id = 'ten_migration' AND consumer_name = 'trace.projector'
      `),
    ).rejects.toMatchObject({ code: "55000" });

    const secondMigration = await migrateDatabase(pool);
    expect(secondMigration.newlyAppliedIds).toEqual([]);
  });
});
