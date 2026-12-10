import type { Pool, PoolClient, QueryResultRow } from "pg";
import { assertMigrationsCurrentOnClient } from "./migration-runner.js";
import { PostgresTransactionCleanupError } from "./tenant-transaction.js";

export const DEFAULT_RUNTIME_ROLE_NAMES = {
  api: "proofstack_api",
  artifact: "proofstack_artifact_maintenance",
  consumer: "proofstack_consumer",
  evaluationWorker: "proofstack_evaluation_worker",
  humanReviewer: "proofstack_human_reviewer",
  identity: "proofstack_identity",
  modelEvaluationWorker: "proofstack_model_evaluation_worker",
  policyAuthor: "proofstack_policy_author",
  policyEvaluationControl: "proofstack_policy_evaluation_control",
  policyEvaluator: "proofstack_policy_evaluator",
  publisher: "proofstack_publisher",
  releaseAuthority: "proofstack_release_authority",
  reviewerAuthority: "proofstack_reviewer_authority",
  replayWorker: "proofstack_replay_worker",
} as const;

const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_]{2,62}$/;
const MIN_ROLE_PASSWORD_LENGTH = 16;
const MAX_ROLE_PASSWORD_LENGTH = 1_024;
const PROVISIONING_LOCK_NAMESPACE = 1_347_571_531;
const PROVISIONING_LOCK_RESOURCE = 1_380_995_663;

type RuntimeRoleKind = keyof typeof DEFAULT_RUNTIME_ROLE_NAMES;

export interface RuntimeRoleCredentials {
  readonly name: string;
  readonly password: string;
}

export interface RuntimeRoleProvisioningOptions {
  readonly api: RuntimeRoleCredentials;
  readonly artifact: RuntimeRoleCredentials;
  readonly consumer: RuntimeRoleCredentials;
  readonly evaluationWorker: RuntimeRoleCredentials;
  readonly humanReviewer: RuntimeRoleCredentials;
  readonly identity: RuntimeRoleCredentials;
  readonly modelEvaluationWorker: RuntimeRoleCredentials;
  readonly policyAuthor: RuntimeRoleCredentials;
  readonly policyEvaluationControl?: RuntimeRoleCredentials;
  readonly policyEvaluator?: RuntimeRoleCredentials;
  readonly publisher: RuntimeRoleCredentials;
  readonly releaseAuthority?: RuntimeRoleCredentials;
  readonly reviewerAuthority?: RuntimeRoleCredentials;
  readonly replayWorker: RuntimeRoleCredentials;
}

export interface RuntimeRoleProvisioningResult {
  readonly createdRoles: readonly string[];
  readonly updatedRoles: readonly string[];
}

interface RoleInspectionRow extends QueryResultRow {
  readonly has_memberships: boolean;
  readonly marker: string | null;
  readonly rolbypassrls: boolean;
  readonly rolcreatedb: boolean;
  readonly rolcreaterole: boolean;
  readonly rolreplication: boolean;
  readonly rolsuper: boolean;
}

interface StatementRow extends QueryResultRow {
  readonly statement: string;
}

const PRIVATE_RELEASE_AUTHORITY_TABLES = [
  "proofstack_release_decisions",
  "proofstack_release_selection_publications",
  "proofstack_release_reviewer_publications",
  "proofstack_release_decision_inputs",
  "proofstack_release_decision_input_sources",
  "proofstack_release_decision_input_plans",
  "proofstack_release_service_credentials",
  "proofstack_release_approvals",
  "proofstack_release_approval_sources",
  "proofstack_release_approval_declarations",
  "proofstack_release_approval_controls",
  "proofstack_release_approval_revocations",
  "proofstack_release_reviewer_roots",
  "proofstack_release_reviewer_authorities",
  "proofstack_release_reviewer_memberships",
  "proofstack_release_reviewer_declarations",
  "proofstack_release_reviewer_basis",
  "proofstack_release_reviewer_lifecycle",
  "proofstack_release_selection_roots",
  "proofstack_release_policy_selections",
  "proofstack_release_selection_policies",
  "proofstack_release_selection_publishers",
  "proofstack_release_selection_lifecycle",
] as const;
const PLATFORM_TABLES = [
  ...PRIVATE_RELEASE_AUTHORITY_TABLES,
  "proofstack_policy_evaluation_requests",
  "proofstack_policy_evaluation_jobs",
  "proofstack_policy_evaluation_attempts",
  "proofstack_policy_evaluation_cancellations",
  "proofstack_policy_evaluation_job_history",
  "proofstack_policy_evaluation_reservations",
  "proofstack_policy_evaluation_snapshots",
  "proofstack_policy_evaluation_results",
  "proofstack_policy_acquisition_allowances",
  "proofstack_policy_evaluation_snapshot_pages",
  "proofstack_api_key_credentials",
  "proofstack_artifact_catalog",
  "proofstack_artifact_purge_receipts",
  "proofstack_artifact_tombstones",
  "proofstack_browser_sessions",
  "proofstack_consumer_receipts",
  "proofstack_comparison_definitions",
  "proofstack_comparison_evidence_snapshots",
  "proofstack_comparison_lineage",
  "proofstack_comparison_record_registry",
  "proofstack_comparison_records",
  "proofstack_comparison_resource_bindings",
  "proofstack_comparison_results",
  "proofstack_evidence_events",
  "proofstack_evaluation_aggregates",
  "proofstack_evaluation_aggregation_policies",
  "proofstack_evaluation_assessments",
  "proofstack_evaluation_criterion_set_statuses",
  "proofstack_evaluation_criterion_sets",
  "proofstack_evaluation_discovery_records",
  "proofstack_evaluation_evaluator_specs",
  "proofstack_evaluation_lineage",
  "proofstack_evaluation_oracle_specs",
  "proofstack_evaluation_qualification_fixture_sets",
  "proofstack_evaluation_qualification_reports",
  "proofstack_evaluation_raw_observations",
  "proofstack_evaluation_record_registry",
  "proofstack_evaluation_records",
  "proofstack_evaluation_resource_bindings",
  "proofstack_evaluation_run_rejections",
  "proofstack_evaluation_run_results",
  "proofstack_evaluation_runs",
  "proofstack_evaluation_source_reviewer_qualifications",
  "proofstack_evaluation_source_reviews",
  "proofstack_evaluation_source_snapshots",
  "proofstack_evaluation_unique_bindings",
  "proofstack_identity_audit_events",
  "proofstack_interaction_fixture_artifact_ownerships",
  "proofstack_interaction_fixture_content_revocations",
  "proofstack_model_assurance_assessments",
  "proofstack_model_assurance_blinded_plans",
  "proofstack_model_assurance_blinded_results",
  "proofstack_model_assurance_calibration_reports",
  "proofstack_model_assurance_human_review_protocols",
  "proofstack_model_assurance_human_review_records",
  "proofstack_model_assurance_human_reviewer_independence",
  "proofstack_model_assurance_independence_declarations",
  "proofstack_model_assurance_independent_critiques",
  "proofstack_model_assurance_model_evaluators",
  "proofstack_model_assurance_model_profiles",
  "proofstack_model_assurance_qualification_reports",
  "proofstack_model_assurance_qualification_suites",
  "proofstack_model_assurance_records",
  "proofstack_oidc_bindings",
  "proofstack_oidc_login_transactions",
  "proofstack_outbox",
  "proofstack_projection_cursors",
  "proofstack_recorded_interaction_fixture_versions",
  "proofstack_recovery_state",
  "proofstack_release_candidate_lineage",
  "proofstack_release_candidate_registry",
  "proofstack_release_candidate_resources",
  "proofstack_release_candidates",
  "proofstack_release_policies",
  "proofstack_release_policy_lifecycle_events",
  "proofstack_release_policy_lineage",
  "proofstack_release_policy_registry",
  "proofstack_release_policy_resources",
  "proofstack_release_policy_rule_sources",
  "proofstack_release_policy_rules",
  "proofstack_release_policy_sources",
  "proofstack_replay_plan_boundaries",
  "proofstack_replay_plan_budgets",
  "proofstack_replay_plan_resources",
  "proofstack_replay_plans",
  "proofstack_replay_attempts",
  "proofstack_replay_attempt_events",
  "proofstack_replay_budget_entries",
  "proofstack_replay_budget_entry_dimensions",
  "proofstack_replay_cancellation_acknowledgements",
  "proofstack_replay_cancellation_requests",
  "proofstack_replay_jobs",
  "proofstack_replay_observations",
  "proofstack_replay_recovery_events",
  "proofstack_replay_targets",
  "proofstack_replay_usage_measurements",
  "proofstack_regression_dataset_members",
  "proofstack_regression_dataset_versions",
  "proofstack_regression_datasets",
  "proofstack_regression_fixture_events",
  "proofstack_regression_fixture_versions",
  "proofstack_regression_fixtures",
  "proofstack_schema_migrations",
  "proofstack_target_releases",
] as const;

const PLATFORM_FUNCTIONS = [
  "public.proofstack_guard_reviewer_publication()",
  "public.proofstack_verify_reviewer_publication()",

  "public.proofstack_reviewer_administrator_context(jsonb)",
  "public.proofstack_recheck_reviewer_administrator(jsonb,jsonb)",
  "public.proofstack_begin_authenticated_reviewer_authority(jsonb,jsonb,text,jsonb)",
  "public.proofstack_begin_authenticated_reviewer_authority_lifecycle(jsonb,jsonb,jsonb)",
  "public.proofstack_read_reviewer_publication_part(jsonb,text,text,text)",
  "public.proofstack_finish_reviewer_publication(jsonb,text,text,jsonb,text,text,text,text)",
  "public.proofstack_read_reviewer_administrator_projection(jsonb,text,text,text,text)",

  "public.proofstack_release_installer_context(jsonb)",
  "public.proofstack_recheck_release_installer(jsonb,jsonb)",
  "public.proofstack_guard_selection_publication()",
  "public.proofstack_verify_selection_publication()",
  "public.proofstack_begin_authenticated_selection(jsonb,jsonb,text,jsonb)",
  "public.proofstack_begin_authenticated_selection_lifecycle(jsonb,jsonb,jsonb)",
  "public.proofstack_read_selection_publication_part(jsonb,text,text,text)",
  "public.proofstack_finish_selection_publication(jsonb,text,text,jsonb,text,text,text,text)",
  "public.proofstack_read_installer_projection(jsonb,text,text)",
  "public.proofstack_reserve_release_decision_request()",
  "public.proofstack_enforce_release_decision_request_reservation()",
  "public.proofstack_try_lock_release_decision_input(jsonb)",
  "public.proofstack_lock_release_decision_input_write()",
  "public.proofstack_verify_release_decision_input_graph()",
  "public.proofstack_store_release_decision_input(jsonb,text)",
  "public.proofstack_read_release_decision_input(jsonb,text)",
  "public.proofstack_validate_release_service_credential()",
  "public.proofstack_lock_release_service_credential_write()",
  "public.proofstack_try_lock_release_service_credential(jsonb,text)",
  "public.proofstack_find_active_release_service_credential(text)",
  "public.proofstack_confirm_release_service_use(jsonb)",
  "public.proofstack_create_release_service_credential(jsonb,jsonb)",
  "public.proofstack_revoke_release_service_credential(jsonb,text,text)",
  "public.proofstack_try_lock_release_approval(jsonb)",
  "public.proofstack_lock_release_approval_write()",
  "public.proofstack_verify_release_approval_graph()",
  "public.proofstack_verify_release_approval_revocation()",
  "public.proofstack_store_release_approval(jsonb,text)",
  "public.proofstack_store_release_approval_revocation(jsonb)",
  "public.proofstack_read_release_approval_subject(jsonb,text,jsonb)",
  "public.proofstack_try_lock_release_reviewer(jsonb)",
  "public.proofstack_lock_release_reviewer_write()",
  "public.proofstack_verify_release_reviewer_graph()",
  "public.proofstack_verify_release_reviewer_lifecycle()",
  "public.proofstack_store_release_reviewer_authority(jsonb,text)",
  "public.proofstack_store_release_reviewer_lifecycle(jsonb)",
  "public.proofstack_read_release_reviewer_root(jsonb,text,text,text)",
  "public.proofstack_release_selection_scope()",
  "public.proofstack_release_authority_time_key(text)",
  "public.proofstack_try_lock_release_selection(jsonb)",
  "public.proofstack_lock_release_selection_write()",
  "public.proofstack_verify_release_selection_graph()",
  "public.proofstack_verify_release_selection_lifecycle()",
  "public.proofstack_store_release_policy_selection(jsonb,text)",
  "public.proofstack_store_release_selection_lifecycle(jsonb)",
  "public.proofstack_read_release_selection_root(jsonb,text,text)",
  "public.proofstack_policy_snapshot_prepare(jsonb)",
  "public.proofstack_policy_snapshot_io_budget(jsonb)",
  "public.proofstack_try_lock_policy_snapshot_metadata(jsonb)",
  "public.proofstack_try_lock_policy_snapshot_source(jsonb,text,text)",
  "public.proofstack_assert_policy_snapshot_metadata_guard()",
  "public.proofstack_stage_policy_snapshot_page(jsonb,text,text,text)",
  "public.proofstack_publish_policy_snapshot(jsonb,text,text)",
  "public.proofstack_verify_policy_snapshot_page()",
  "public.proofstack_verify_policy_snapshot_root()",
  "public.proofstack_verify_policy_snapshot_commit_fence()",
  "public.proofstack_read_policy_snapshot(text,text)",
  "public.proofstack_read_policy_snapshot_page(text,text,integer)",
  "public.proofstack_policy_evaluation_scope()",
  "public.proofstack_policy_evaluation_utc(timestamp with time zone)",
  "public.proofstack_policy_evaluation_zero_usage()",
  "public.proofstack_policy_evaluation_project_job(jsonb)",
  "public.proofstack_policy_evaluation_lock_job(text)",
  "public.proofstack_policy_evaluation_assert_fence(jsonb,jsonb,timestamp with time zone)",
  "public.proofstack_policy_evaluation_close_attempt(jsonb,jsonb)",
  "public.proofstack_policy_evaluation_history_limit(jsonb,timestamp with time zone)",
  "public.proofstack_policy_evaluation_close_for_retry(jsonb,text,timestamp with time zone)",
  "public.proofstack_policy_evaluation_history_complete()",
  "public.proofstack_create_policy_evaluation_job(jsonb,text,text)",
  "public.proofstack_read_policy_evaluation_job(text)",
  "public.proofstack_read_policy_evaluation_job_for_request(text,text)",
  "public.proofstack_claim_policy_evaluation_job(text,text,text,text)",
  "public.proofstack_heartbeat_policy_evaluation_job(jsonb)",
  "public.proofstack_start_policy_evaluation_computation(jsonb)",
  "public.proofstack_publish_policy_evaluation_result(jsonb,text,text)",
  "public.proofstack_read_policy_evaluation_result(text,text)",
  "public.proofstack_verify_policy_result_commit()",
  "public.proofstack_validate_policy_acquisition_allowance(jsonb,boolean)",
  "public.proofstack_protect_policy_acquisition_allowance()",
  "public.proofstack_close_policy_acquisition_ledger(jsonb,jsonb)",
  "public.proofstack_check_policy_acquisition_commit()",
  "public.proofstack_charge_unknown_policy_acquisition(jsonb)",
  "public.proofstack_reserve_policy_acquisition(jsonb,text)",
  "public.proofstack_settle_policy_acquisition(jsonb,text,jsonb)",
  "public.proofstack_verify_policy_computation_commit_fence()",
  "public.proofstack_reserve_policy_evaluation_work(jsonb,text,jsonb)",
  "public.proofstack_cancel_policy_evaluation_job(text,text,text,text)",
  "public.proofstack_interrupt_policy_evaluation_job(jsonb,text)",
  "public.proofstack_reclaim_policy_evaluation_job(text)",
  "public.proofstack_recover_policy_evaluation_job(text)",
  "public.proofstack_guard_policy_evaluation_job_projection()",
  "public.proofstack_guard_policy_evaluation_attempt_projection()",
  "public.proofstack_policy_evaluation_expected_intents(jsonb)",
  "public.proofstack_append_policy_evaluation_job_history(jsonb,text,text,jsonb)",
  "public.proofstack_read_policy_evaluation_history_head(text)",
  "public.proofstack_read_policy_evaluation_history_head_at(text,integer)",
  "public.proofstack_policy_evaluation_io_budget(text,jsonb)",
  "public.proofstack_read_policy_evaluation_history_page(jsonb,integer)",
  "public.proofstack_prepare_policy_evaluation_job_mutation(text)",
  "public.proofstack_policy_evaluation_intent_status(text,text,jsonb,timestamp with time zone)",
  "public.proofstack_acknowledge_replay_cancellation(text, text, text, text, text, text, bigint, bigint, text, text)",
  "public.proofstack_acknowledge_replay_cancellation_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, text)",
  "public.proofstack_append_replay_execution_observation(text, text, text, text, text, text, bigint, bigint, text, jsonb)",
  "public.proofstack_append_replay_execution_observation_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, jsonb)",
  "public.proofstack_append_replay_usage_observation(text, text, text, text, text, text, bigint, bigint, text, text, text, jsonb)",
  "public.proofstack_append_replay_usage_observation_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, text, text, jsonb)",
  "public.proofstack_apply_replay_recovery_epoch_to_attempt()",
  "public.proofstack_apply_replay_recovery_epoch_to_job()",
  "public.proofstack_assert_current_replay_recovery_epoch(bigint)",
  "public.proofstack_begin_replay_recovery()",
  "public.proofstack_claim_replay_job(text, text, text, text, text, text, text, text, text, bigint)",
  "public.proofstack_claim_replay_job_before_recovery_epoch(text, text, text, text, text, text, text, text, text, bigint)",
  "public.proofstack_complete_replay_job(text, text, text, text, text, text, bigint, bigint, text, text, jsonb, jsonb)",
  "public.proofstack_complete_replay_job_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, text, jsonb, jsonb)",
  "public.proofstack_comparison_record_references(text, jsonb)",
  "public.proofstack_consume_oidc_login_transaction(text)",
  "public.proofstack_create_api_key(text, text, text, text, text, text[], jsonb, text, integer, integer, integer, integer, text, text, timestamptz, text)",
  "public.proofstack_create_browser_session(text, text, text, text, integer, integer)",
  "public.proofstack_create_oidc_binding(text, text, text, text, text, text, text[], text[], jsonb, text)",
  "public.proofstack_create_oidc_login_transaction(text, text, integer)",
  "public.proofstack_create_replay_job(text, text, text, text, text, text, text)",
  "public.proofstack_create_replay_job_before_recovery_epoch(text, text, text, text, text, text, text)",
  "public.proofstack_current_replay_recovery_epoch()",
  "public.proofstack_disable_oidc_binding(text, text, text, text)",
  "public.proofstack_find_active_api_key(text)",
  "public.proofstack_find_active_oidc_binding(text, text, text)",
  "public.proofstack_find_and_touch_active_browser_session(text)",
  "public.proofstack_find_api_key(text, text)",
  "public.proofstack_evaluation_record_references(text, text, jsonb)",
  "public.proofstack_evaluation_intent_status(text, text, text, text, jsonb, timestamp with time zone)",
  "public.proofstack_guard_artifact_catalog_mutation()",
  "public.proofstack_guard_artifact_timestamp_integrity()",
  "public.proofstack_guard_api_key_mutation()",
  "public.proofstack_guard_browser_session_mutation()",
  "public.proofstack_guard_consumer_receipt_transition()",
  "public.proofstack_guard_evaluation_lineage_cycle()",
  "public.proofstack_guard_interaction_fixture_ownership()",
  "public.proofstack_guard_interaction_fixture_tombstone()",
  "public.proofstack_guard_oidc_binding_mutation()",
  "public.proofstack_guard_oidc_login_transaction_mutation()",
  "public.proofstack_guard_outbox_mutation()",
  "public.proofstack_guard_projection_cursor()",
  "public.proofstack_guard_replay_artifact_tombstone()",
  "public.proofstack_guard_replay_attempt_transition()",
  "public.proofstack_guard_replay_boundary_artifacts()",
  "public.proofstack_guard_replay_job_root_mutation()",
  "public.proofstack_guard_target_release_artifacts()",
  "public.proofstack_heartbeat_replay_job(text, text, text, text, text, text, bigint, bigint, bigint)",
  "public.proofstack_heartbeat_replay_job_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, bigint)",
  "public.proofstack_insert_comparison_record(jsonb)",
  "public.proofstack_insert_evaluation_record(jsonb)",
  "public.proofstack_insert_model_assurance_record(jsonb)",
  "public.proofstack_insert_release_candidate(jsonb)",
  "public.proofstack_insert_release_policy(jsonb)",
  "public.proofstack_insert_release_policy_lifecycle(jsonb)",
  "public.proofstack_lock_policy_evaluation_source_write()",
  "public.proofstack_lock_policy_evaluation_metadata_write()",
  "public.proofstack_lock_policy_evaluation_recovery_write()",
  "public.proofstack_lock_release_oidc_source_write()",
  "public.proofstack_model_assurance_record_references(text, text, jsonb)",
  "public.proofstack_purge_browser_sessions()",
  "public.proofstack_purge_oidc_login_transactions()",
  "public.proofstack_publish_comparison_record(jsonb)",
  "public.proofstack_publish_evaluation_control_record(jsonb)",
  "public.proofstack_publish_evaluation_execution_record(jsonb)",
  "public.proofstack_publish_model_assurance_control_record(jsonb)",
  "public.proofstack_publish_model_assurance_execution_record(jsonb)",
  "public.proofstack_publish_model_assurance_human_review_record(jsonb)",
  "public.proofstack_publish_release_candidate(jsonb)",
  "public.proofstack_publish_release_policy(jsonb)",
  "public.proofstack_publish_release_policy_lifecycle(jsonb)",
  "public.proofstack_record_api_key_use(text, text, text)",
  "public.proofstack_record_replay_attempt_event()",
  "public.proofstack_read_replay_job_snapshot(text, text, text)",
  "public.proofstack_regression_publication_intent_status(text, text, text, text, text, jsonb, timestamptz)",
  "public.proofstack_release_candidate_intent_status(text, text, jsonb, timestamp with time zone)",
  "public.proofstack_release_policy_intent_status(text, text, jsonb, timestamp with time zone)",
  "public.proofstack_release_policy_lifecycle_intent_status(text, text, jsonb, timestamp with time zone)",
  "public.proofstack_replay_publication_intent_status(text, text, text, text, text, jsonb, timestamptz)",
  "public.proofstack_replay_job_intent_status(text, text, text, jsonb, timestamptz)",
  "public.proofstack_reject_append_only_mutation()",
  "public.proofstack_reject_artifact_receipt_mutation()",
  "public.proofstack_reject_evidence_mutation()",
  "public.proofstack_reject_identity_audit_mutation()",
  "public.proofstack_require_artifact_lifecycle_receipt()",
  "public.proofstack_require_identity_tenant(text)",
  "public.proofstack_revoke_api_key(text, text, text, text)",
  "public.proofstack_revoke_browser_session(text)",
  "public.proofstack_request_replay_cancellation(text, text, text, text, text, text, text)",
  "public.proofstack_reconcile_replay_budget(text, text, text, text, text, text, bigint, bigint, text, text, jsonb)",
  "public.proofstack_reconcile_replay_budget_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, text, jsonb)",
  "public.proofstack_reserve_replay_budget(text, text, text, text, text, text, bigint, bigint, text, jsonb, jsonb)",
  "public.proofstack_reserve_replay_budget_before_recovery_epoch(text, text, text, text, text, text, bigint, bigint, text, jsonb, jsonb)",
  "public.proofstack_rotate_api_key(text, text, text, text, text, integer, integer, integer, integer, text, text, timestamptz, text)",
  "public.proofstack_try_lock_policy_evaluation_source(text, text)",
  "public.proofstack_try_lock_policy_evaluation_metadata()",
  "public.proofstack_try_lock_release_oidc_source(text, text)",
  "public.proofstack_update_oidc_binding(text, text, text[], text[], jsonb, text)",
  "public.proofstack_valid_regression_text(text, integer)",
  "public.proofstack_valid_resource_scope(jsonb)",
  "public.proofstack_valid_user_capabilities(text[])",
  "public.proofstack_valid_user_roles(text[])",
  "public.proofstack_valid_workload_capabilities(text[])",
  "public.proofstack_verify_interaction_fixture_revocation()",
  "public.proofstack_verify_comparison_lineage_count()",
  "public.proofstack_verify_comparison_record_body()",
  "public.proofstack_verify_evaluation_lineage_count()",
  "public.proofstack_verify_evaluation_record_body()",
  "public.proofstack_verify_release_candidate_body()",
  "public.proofstack_verify_release_candidate_lineage()",
  "public.proofstack_verify_release_policy_graph()",
  "public.proofstack_verify_release_policy_lifecycle()",
  "public.proofstack_verify_recorded_interaction_fixture()",
  "public.proofstack_verify_regression_dataset_member_count()",
  "public.proofstack_verify_regression_fixture_event_count()",
  "public.proofstack_verify_replay_plan_rows()",
  "public.proofstack_verify_replay_budget_entry_dimensions()",
  "public.proofstack_verify_replay_usage_measurements()",
  "public.proofstack_write_identity_audit(text, text, text, text, text, text, text, timestamptz)",
] as const;

const POLICY_JOB_READ_GRANTS = [
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_result(text,text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_snapshot(text,text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_snapshot_page(text,text,integer) TO %ROLE%",
  "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_job(text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_job_for_request(text,text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_history_head(text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_history_head_at(text,integer) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_read_policy_evaluation_history_page(jsonb,integer) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_prepare_policy_evaluation_job_mutation(text) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_policy_evaluation_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
  "GRANT EXECUTE ON FUNCTION public.proofstack_append_policy_evaluation_job_history(jsonb,text,text,jsonb) TO %ROLE%",
] as const;
const GRANTS: Record<RuntimeRoleKind, readonly string[]> = {
  reviewerAuthority: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reviewer_administrator_context(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_recheck_reviewer_administrator(jsonb,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_begin_authenticated_reviewer_authority(jsonb,jsonb,text,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_begin_authenticated_reviewer_authority_lifecycle(jsonb,jsonb,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_reviewer_publication_part(jsonb,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_finish_reviewer_publication(jsonb,text,text,jsonb,text,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_reviewer_administrator_projection(jsonb,text,text,text,text) TO %ROLE%",
  ],
  releaseAuthority: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_installer_context(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_recheck_release_installer(jsonb,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_begin_authenticated_selection(jsonb,jsonb,text,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_begin_authenticated_selection_lifecycle(jsonb,jsonb,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_selection_publication_part(jsonb,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_finish_selection_publication(jsonb,text,text,jsonb,text,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_installer_projection(jsonb,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_lifecycle_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
  ],
  policyEvaluationControl: [
    ...POLICY_JOB_READ_GRANTS,
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_policy_evaluation_job(jsonb,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_cancel_policy_evaluation_job(text,text,text,text) TO %ROLE%",
  ],
  policyEvaluator: [
    ...POLICY_JOB_READ_GRANTS,
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_candidate_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_evaluation_intent_status(text,text,text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_lifecycle_intent_status(text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_regression_publication_intent_status(text,text,text,text,text,jsonb,timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_replay_publication_intent_status(text,text,text,text,text,jsonb,timestamp with time zone) TO %ROLE%",
    `GRANT SELECT ON TABLE ${PLATFORM_TABLES.filter(
      (table) =>
        !(PRIVATE_RELEASE_AUTHORITY_TABLES as readonly string[]).includes(table) &&
        /^(proofstack_(artifact_|comparison_|evaluation_|model_assurance_|interaction_fixture_|regression_|recorded_interaction_fixture_|release_candidate_|release_candidates$|release_policy_|release_policies$|replay_|target_releases$|evidence_events$))/.test(
          table,
        ),
    )
      .map((table) => `public.${table}`)
      .join(", ")} TO %ROLE%`,
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_replay_job_snapshot(text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_policy_snapshot_prepare(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_policy_snapshot_io_budget(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_try_lock_policy_snapshot_metadata(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_try_lock_policy_snapshot_source(jsonb,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_stage_policy_snapshot_page(jsonb,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_policy_snapshot(jsonb,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_policy_evaluation_io_budget(text,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_claim_policy_evaluation_job(text,text,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_heartbeat_policy_evaluation_job(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_start_policy_evaluation_computation(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_policy_evaluation_result(jsonb,text,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reserve_policy_acquisition(jsonb,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_settle_policy_acquisition(jsonb,text,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reserve_policy_evaluation_work(jsonb,text,jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_interrupt_policy_evaluation_job(jsonb,text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reclaim_policy_evaluation_job(text) TO %ROLE%",
  ],
  api: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_evidence_events TO %ROLE%",
    "GRANT INSERT ON TABLE public.proofstack_outbox TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_evaluation_record_registry, public.proofstack_evaluation_resource_bindings, public.proofstack_evaluation_lineage, public.proofstack_evaluation_unique_bindings, public.proofstack_evaluation_records TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_model_assurance_records TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_comparison_record_registry, public.proofstack_comparison_resource_bindings, public.proofstack_comparison_lineage, public.proofstack_comparison_records TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_comparison_record(jsonb) TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_release_candidate_registry, public.proofstack_release_candidate_resources, public.proofstack_release_candidate_lineage, public.proofstack_release_candidates TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_release_candidate(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_candidate_intent_status(text, text, jsonb, timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_evaluation_control_record(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_model_assurance_control_record(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_evaluation_intent_status(text, text, text, text, jsonb, timestamp with time zone) TO %ROLE%",
    "GRANT SELECT, INSERT, UPDATE ON TABLE public.proofstack_artifact_catalog TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_artifact_tombstones TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_artifact_purge_receipts TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_regression_fixtures, public.proofstack_regression_fixture_versions, public.proofstack_regression_fixture_events, public.proofstack_regression_datasets, public.proofstack_regression_dataset_versions, public.proofstack_regression_dataset_members TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_recorded_interaction_fixture_versions, public.proofstack_interaction_fixture_artifact_ownerships, public.proofstack_interaction_fixture_content_revocations TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_replay_targets, public.proofstack_target_releases, public.proofstack_replay_plan_resources, public.proofstack_replay_plans, public.proofstack_replay_plan_budgets, public.proofstack_replay_plan_boundaries TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_replay_jobs, public.proofstack_replay_attempts, public.proofstack_replay_cancellation_requests, public.proofstack_replay_cancellation_acknowledgements, public.proofstack_replay_budget_entries, public.proofstack_replay_budget_entry_dimensions, public.proofstack_replay_observations, public.proofstack_replay_usage_measurements TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_replay_job(text, text, text, text, text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_request_replay_cancellation(text, text, text, text, text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_replay_job_snapshot(text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_replay_job_intent_status(text, text, text, jsonb, timestamptz) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_regression_publication_intent_status(text, text, text, text, text, jsonb, timestamptz) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_replay_publication_intent_status(text, text, text, text, text, jsonb, timestamptz) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_valid_regression_text(text, integer) TO %ROLE%",
  ],
  artifact: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_interaction_fixture_artifact_ownerships, public.proofstack_interaction_fixture_content_revocations TO %ROLE%",
    "GRANT SELECT, UPDATE ON TABLE public.proofstack_artifact_catalog TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_artifact_tombstones TO %ROLE%",
    "GRANT SELECT, INSERT ON TABLE public.proofstack_artifact_purge_receipts TO %ROLE%",
  ],
  consumer: [
    "GRANT SELECT, INSERT, UPDATE ON TABLE public.proofstack_consumer_receipts TO %ROLE%",
    "GRANT SELECT, INSERT, UPDATE ON TABLE public.proofstack_projection_cursors TO %ROLE%",
  ],
  evaluationWorker: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_evaluation_record_registry, public.proofstack_evaluation_resource_bindings, public.proofstack_evaluation_lineage, public.proofstack_evaluation_unique_bindings, public.proofstack_evaluation_records TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_evaluation_execution_record(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_evaluation_intent_status(text, text, text, text, jsonb, timestamp with time zone) TO %ROLE%",
  ],
  humanReviewer: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_evaluation_record_registry, public.proofstack_evaluation_resource_bindings, public.proofstack_evaluation_lineage, public.proofstack_evaluation_unique_bindings, public.proofstack_evaluation_records TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_model_assurance_records TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_model_assurance_human_review_record(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_evaluation_intent_status(text, text, text, text, jsonb, timestamp with time zone) TO %ROLE%",
  ],
  identity: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_find_active_api_key(text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_find_api_key(text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_api_key(text, text, text, text, text, text[], jsonb, text, integer, integer, integer, integer, text, text, timestamptz, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_rotate_api_key(text, text, text, text, text, integer, integer, integer, integer, text, text, timestamptz, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_revoke_api_key(text, text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_record_api_key_use(text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_oidc_binding(text, text, text, text, text, text, text[], text[], jsonb, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_find_active_oidc_binding(text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_update_oidc_binding(text, text, text[], text[], jsonb, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_disable_oidc_binding(text, text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_oidc_login_transaction(text, text, integer) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_consume_oidc_login_transaction(text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_purge_oidc_login_transactions() TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_create_browser_session(text, text, text, text, integer, integer) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_find_and_touch_active_browser_session(text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_revoke_browser_session(text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_purge_browser_sessions() TO %ROLE%",
  ],
  modelEvaluationWorker: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_evaluation_record_registry, public.proofstack_evaluation_resource_bindings, public.proofstack_evaluation_lineage, public.proofstack_evaluation_unique_bindings, public.proofstack_evaluation_records TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_model_assurance_records TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_model_assurance_execution_record(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_evaluation_intent_status(text, text, text, text, jsonb, timestamp with time zone) TO %ROLE%",
  ],
  policyAuthor: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_release_policy_registry, public.proofstack_release_policy_resources, public.proofstack_release_policy_lineage, public.proofstack_release_policies, public.proofstack_release_policy_sources, public.proofstack_release_policy_rules, public.proofstack_release_policy_rule_sources, public.proofstack_release_policy_lifecycle_events TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_release_policy(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_publish_release_policy_lifecycle(jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_intent_status(text, text, jsonb, timestamp with time zone) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_release_policy_lifecycle_intent_status(text, text, jsonb, timestamp with time zone) TO %ROLE%",
  ],
  publisher: ["GRANT SELECT, UPDATE ON TABLE public.proofstack_outbox TO %ROLE%"],
  replayWorker: [
    "GRANT SELECT ON TABLE public.proofstack_schema_migrations TO %ROLE%",
    "GRANT SELECT ON TABLE public.proofstack_replay_targets, public.proofstack_target_releases, public.proofstack_replay_plan_resources, public.proofstack_replay_plans, public.proofstack_replay_plan_budgets, public.proofstack_replay_plan_boundaries TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_replay_publication_intent_status(text, text, text, text, text, jsonb, timestamptz) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_acknowledge_replay_cancellation(text, text, text, text, text, text, bigint, bigint, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_append_replay_execution_observation(text, text, text, text, text, text, bigint, bigint, text, jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_append_replay_usage_observation(text, text, text, text, text, text, bigint, bigint, text, text, text, jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_claim_replay_job(text, text, text, text, text, text, text, text, text, bigint) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_complete_replay_job(text, text, text, text, text, text, bigint, bigint, text, text, jsonb, jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_heartbeat_replay_job(text, text, text, text, text, text, bigint, bigint, bigint) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_read_replay_job_snapshot(text, text, text) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reconcile_replay_budget(text, text, text, text, text, text, bigint, bigint, text, text, jsonb) TO %ROLE%",
    "GRANT EXECUTE ON FUNCTION public.proofstack_reserve_replay_budget(text, text, text, text, text, text, bigint, bigint, text, jsonb, jsonb) TO %ROLE%",
  ],
};

export class RuntimeRoleProvisioningError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RuntimeRoleProvisioningError";
  }
}

function validateCredentials(
  kind: RuntimeRoleKind,
  credentials: RuntimeRoleCredentials,
): RuntimeRoleCredentials {
  if (!ROLE_NAME_PATTERN.test(credentials.name)) {
    throw new RuntimeRoleProvisioningError(
      `${kind} role name must match ${ROLE_NAME_PATTERN.source}`,
    );
  }
  if (
    credentials.password.length < MIN_ROLE_PASSWORD_LENGTH ||
    credentials.password.length > MAX_ROLE_PASSWORD_LENGTH ||
    credentials.password.includes("\0")
  ) {
    throw new RuntimeRoleProvisioningError(
      `${kind} role password must contain between ${MIN_ROLE_PASSWORD_LENGTH} and ${MAX_ROLE_PASSWORD_LENGTH} non-NUL characters`,
    );
  }
  return credentials;
}

function validateOptions(options: RuntimeRoleProvisioningOptions): RuntimeRoleProvisioningOptions {
  if ((options.policyEvaluationControl === undefined) !== (options.policyEvaluator === undefined))
    throw new RuntimeRoleProvisioningError(
      "Policy control and evaluator roles must be configured together",
    );
  const validated = {
    api: validateCredentials("api", options.api),
    artifact: validateCredentials("artifact", options.artifact),
    consumer: validateCredentials("consumer", options.consumer),
    evaluationWorker: validateCredentials("evaluationWorker", options.evaluationWorker),
    humanReviewer: validateCredentials("humanReviewer", options.humanReviewer),
    identity: validateCredentials("identity", options.identity),
    modelEvaluationWorker: validateCredentials(
      "modelEvaluationWorker",
      options.modelEvaluationWorker,
    ),
    policyAuthor: validateCredentials("policyAuthor", options.policyAuthor),
    publisher: validateCredentials("publisher", options.publisher),
    replayWorker: validateCredentials("replayWorker", options.replayWorker),
    ...(options.reviewerAuthority === undefined
      ? {}
      : { reviewerAuthority: validateCredentials("reviewerAuthority", options.reviewerAuthority) }),
    ...(options.releaseAuthority === undefined
      ? {}
      : { releaseAuthority: validateCredentials("releaseAuthority", options.releaseAuthority) }),
    ...(options.policyEvaluationControl === undefined
      ? {}
      : {
          policyEvaluationControl: validateCredentials(
            "policyEvaluationControl",
            options.policyEvaluationControl,
          ),
        }),
    ...(options.policyEvaluator === undefined
      ? {}
      : { policyEvaluator: validateCredentials("policyEvaluator", options.policyEvaluator) }),
  };
  const names = Object.values(validated).map(({ name }) => name);
  if (new Set(names).size !== names.length) {
    throw new RuntimeRoleProvisioningError("Runtime database role names must be distinct");
  }
  return validated;
}

function quotedRole(roleName: string): string {
  return `"${roleName}"`;
}

function markerFor(kind: RuntimeRoleKind): string {
  return `proofstack-managed-runtime-role:v1:${kind}`;
}

async function formattedRoleStatement(
  client: PoolClient,
  operation: "ALTER" | "CREATE",
  roleName: string,
  password: string,
): Promise<string> {
  const result = await client.query<StatementRow>(
    `SELECT format(
      '${operation} ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
      $1::text,
      $2::text
    ) AS statement`,
    [roleName, password],
  );
  const statement = result.rows[0]?.statement;
  if (!statement)
    throw new RuntimeRoleProvisioningError("PostgreSQL did not format a role statement");
  return statement;
}

async function inspectRole(
  client: PoolClient,
  roleName: string,
): Promise<RoleInspectionRow | null> {
  const result = await client.query<RoleInspectionRow>(
    `
      SELECT
        rolsuper,
        rolcreatedb,
        rolcreaterole,
        rolreplication,
        rolbypassrls,
        shobj_description(oid, 'pg_authid') AS marker,
        EXISTS (
          SELECT 1
          FROM pg_auth_members
          WHERE roleid = pg_roles.oid OR member = pg_roles.oid
        ) AS has_memberships
      FROM pg_roles
      WHERE rolname = $1
    `,
    [roleName],
  );
  return result.rows[0] ?? null;
}

function assertManagedRole(kind: RuntimeRoleKind, roleName: string, row: RoleInspectionRow): void {
  if (row.marker !== markerFor(kind)) {
    throw new RuntimeRoleProvisioningError(
      `Refusing to modify existing unmanaged PostgreSQL role ${roleName}`,
    );
  }
  if (
    row.rolsuper ||
    row.rolcreatedb ||
    row.rolcreaterole ||
    row.rolreplication ||
    row.rolbypassrls ||
    row.has_memberships
  ) {
    throw new RuntimeRoleProvisioningError(
      `Managed PostgreSQL role ${roleName} has elevated attributes or memberships`,
    );
  }
}

async function provisionRole(
  client: PoolClient,
  kind: RuntimeRoleKind,
  credentials: RuntimeRoleCredentials,
): Promise<"created" | "updated"> {
  const existing = await inspectRole(client, credentials.name);
  const operation = existing ? "ALTER" : "CREATE";
  if (existing) assertManagedRole(kind, credentials.name, existing);

  const roleStatement = await formattedRoleStatement(
    client,
    operation,
    credentials.name,
    credentials.password,
  );
  await client.query(roleStatement);
  const role = quotedRole(credentials.name);
  if (!existing) {
    await client.query(`COMMENT ON ROLE ${role} IS '${markerFor(kind)}'`);
  }

  await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await client.query(
    `REVOKE ALL PRIVILEGES ON TABLE ${PLATFORM_TABLES.map((table) => `public.${table}`).join(", ")} FROM ${role}`,
  );
  await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${role}`);
  await client.query(
    `REVOKE ALL PRIVILEGES ON FUNCTION ${PLATFORM_FUNCTIONS.join(", ")} FROM ${role}`,
  );
  for (const grant of GRANTS[kind]) {
    await client.query(grant.replace("%ROLE%", role));
  }
  return existing ? "updated" : "created";
}

async function assertSchemaCurrent(client: PoolClient): Promise<void> {
  try {
    await assertMigrationsCurrentOnClient(client);
  } catch (error) {
    throw new RuntimeRoleProvisioningError(
      "ProofStack migrations must be current before provisioning runtime roles",
      { cause: error },
    );
  }

  const result = await client.query<{ readonly present: boolean }>(`
    SELECT every(to_regclass(name) IS NOT NULL) AS present
    FROM unnest(ARRAY[
      'public.proofstack_schema_migrations',
      'public.proofstack_api_key_credentials',
      'public.proofstack_artifact_catalog',
      'public.proofstack_artifact_purge_receipts',
      'public.proofstack_artifact_tombstones',
      'public.proofstack_browser_sessions',
      'public.proofstack_evidence_events',
      'public.proofstack_evaluation_record_registry',
      'public.proofstack_evaluation_resource_bindings',
      'public.proofstack_evaluation_lineage',
      'public.proofstack_evaluation_unique_bindings',
      'public.proofstack_evaluation_records',
      'public.proofstack_evaluation_aggregation_policies',
      'public.proofstack_evaluation_assessments',
      'public.proofstack_evaluation_criterion_sets',
      'public.proofstack_evaluation_criterion_set_statuses',
      'public.proofstack_evaluation_discovery_records',
      'public.proofstack_evaluation_aggregates',
      'public.proofstack_evaluation_runs',
      'public.proofstack_evaluation_run_rejections',
      'public.proofstack_evaluation_run_results',
      'public.proofstack_evaluation_evaluator_specs',
      'public.proofstack_evaluation_oracle_specs',
      'public.proofstack_evaluation_qualification_fixture_sets',
      'public.proofstack_evaluation_qualification_reports',
      'public.proofstack_evaluation_raw_observations',
      'public.proofstack_evaluation_source_reviews',
      'public.proofstack_evaluation_source_reviewer_qualifications',
      'public.proofstack_evaluation_source_snapshots',
      'public.proofstack_identity_audit_events',
      'public.proofstack_interaction_fixture_artifact_ownerships',
      'public.proofstack_interaction_fixture_content_revocations',
      'public.proofstack_comparison_record_registry',
      'public.proofstack_comparison_resource_bindings',
      'public.proofstack_comparison_lineage',
      'public.proofstack_comparison_records',
      'public.proofstack_model_assurance_records',
      'public.proofstack_oidc_bindings',
      'public.proofstack_oidc_login_transactions',
      'public.proofstack_outbox',
      'public.proofstack_projection_cursors',
      'public.proofstack_consumer_receipts',
      'public.proofstack_recorded_interaction_fixture_versions',
      'public.proofstack_release_candidate_registry',
      'public.proofstack_release_candidate_resources',
      'public.proofstack_release_candidate_lineage',
      'public.proofstack_release_candidates',
      'public.proofstack_release_policies',
      'public.proofstack_release_policy_lifecycle_events',
      'public.proofstack_release_policy_lineage',
      'public.proofstack_release_policy_registry',
      'public.proofstack_release_policy_resources',
      'public.proofstack_release_policy_rule_sources',
      'public.proofstack_release_policy_rules',
      'public.proofstack_release_policy_sources',
      'public.proofstack_replay_targets',
      'public.proofstack_target_releases',
      'public.proofstack_replay_plan_resources',
      'public.proofstack_replay_plans',
      'public.proofstack_replay_plan_budgets',
      'public.proofstack_replay_plan_boundaries',
      'public.proofstack_replay_jobs',
      'public.proofstack_replay_attempts',
      'public.proofstack_replay_attempt_events',
      'public.proofstack_replay_cancellation_requests',
      'public.proofstack_replay_cancellation_acknowledgements',
      'public.proofstack_replay_budget_entries',
      'public.proofstack_replay_budget_entry_dimensions',
      'public.proofstack_replay_observations',
      'public.proofstack_replay_usage_measurements',
      'public.proofstack_regression_fixtures',
      'public.proofstack_regression_fixture_versions',
      'public.proofstack_regression_fixture_events',
      'public.proofstack_regression_datasets',
      'public.proofstack_regression_dataset_versions',
      'public.proofstack_regression_dataset_members'
    ]) AS required(name)
  `);
  if (result.rows[0]?.present !== true) {
    throw new RuntimeRoleProvisioningError(
      "ProofStack migrations must be current before provisioning runtime roles",
    );
  }
}

export async function provisionRuntimeRoles(
  pool: Pick<Pool, "connect">,
  options: RuntimeRoleProvisioningOptions,
): Promise<RuntimeRoleProvisioningResult> {
  const validated = validateOptions(options);
  const client = await pool.connect();
  let connectionDestroyed = false;
  let transactionStarted = false;

  try {
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
        PROVISIONING_LOCK_NAMESPACE,
        PROVISIONING_LOCK_RESOURCE,
      ]);
      await assertSchemaCurrent(client);
      await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await client.query(
        `REVOKE ALL PRIVILEGES ON TABLE ${PRIVATE_RELEASE_AUTHORITY_TABLES.map((table) => `public.${table}`).join(", ")} FROM PUBLIC`,
      );
      await client.query(
        `REVOKE ALL PRIVILEGES ON FUNCTION ${PLATFORM_FUNCTIONS.join(", ")} FROM PUBLIC`,
      );

      const createdRoles: string[] = [];
      const updatedRoles: string[] = [];
      for (const kind of [
        "api",
        "identity",
        "policyAuthor",
        "evaluationWorker",
        "modelEvaluationWorker",
        "humanReviewer",
        "replayWorker",
        "artifact",
        "publisher",
        "consumer",
      ] as const) {
        const outcome = await provisionRole(client, kind, validated[kind]);
        (outcome === "created" ? createdRoles : updatedRoles).push(validated[kind].name);
      }
      for (const kind of [
        "policyEvaluationControl",
        "policyEvaluator",
        "releaseAuthority",
        "reviewerAuthority",
      ] as const) {
        const credentials = validated[kind];
        if (credentials === undefined) continue;
        const outcome = await provisionRole(client, kind, credentials);
        (outcome === "created" ? createdRoles : updatedRoles).push(credentials.name);
      }

      await client.query("COMMIT");
      transactionStarted = false;
      return { createdRoles, updatedRoles };
    } catch (operationError) {
      if (!transactionStarted) {
        client.release(true);
        connectionDestroyed = true;
        throw operationError;
      }
      try {
        await client.query("ROLLBACK");
        transactionStarted = false;
      } catch (rollbackError) {
        client.release(true);
        connectionDestroyed = true;
        throw new PostgresTransactionCleanupError(operationError, rollbackError);
      }
      throw operationError;
    }
  } finally {
    if (!connectionDestroyed) client.release();
  }
}
