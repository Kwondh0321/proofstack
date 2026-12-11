import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { type ApiConfig, createApp } from "@proofstack/api/composition";
import {
  ArtifactCipher,
  ArtifactConflictError,
  ArtifactNotFoundError,
  ArtifactObjectMissingError,
  ArtifactProtectionError,
  ArtifactUnavailableError,
  LocalArtifactKeyring,
  PurgeArtifact,
  ReadArtifact,
  ReserveArtifact,
  SecureArtifactIdentityGenerator,
  StrictArtifactContentInspector,
  TombstoneArtifact,
  UploadArtifact,
} from "@proofstack/artifacts";
import type {
  EvidenceEnvelope,
  EvidenceScope,
  InteractionCaptureManifest,
  PolicyEvaluationJobHistoryEntry,
  PolicyEvaluationJobSnapshot,
  PolicyEvaluationSnapshot,
  PolicyEvaluationSnapshotPageSet,
  PolicyEvaluation,
  PrincipalContext,
  RecordedInteractionFixtureVersion,
  RecordedInteractionFixtureVersionDefinition,
  RegressionDatasetVersion,
  RegressionFixtureVersion,
  ReleaseCandidate,
  ReleasePolicy,
  ReleasePolicyLifecycleEvent,
  ReplayPlanDefinition,
  ReserveArtifactRequest,
  TargetReleaseDefinition,
} from "@proofstack/contracts";
import {
  encodePolicyEvaluationJobHistoryEntry,
  encodeReleaseDecisionDefinition,
  RELEASE_DECISION_ALGORITHM_VERSION,
  RELEASE_DECISION_SCHEMA_VERSION,
  ReleaseDecisionDefinitionSchema,
  InteractionCaptureManifestSchema,
  PolicyEvaluationJobSnapshotSchema,
  PolicyEvaluationJobStatusSchema,
  MAX_POLICY_RULES,
  POLICY_EVALUATION_JOB_HISTORY_PAGE_SIZE,
  RecordedInteractionFixtureVersionDefinitionSchema,
  ReplayJobSchema,
  ReplayPlanSchema,
  ReplayWorkerMutationFenceSchema,
  serializeEvaluationCanonicalJson,
  TargetReleaseSchema,
  TraceResponseSchema,
} from "@proofstack/contracts";
import {
  AuthoritySplitModelAssuranceRepository,
  CreateModelAssuranceAssessment,
  createPolicyEvaluationJobHistoryEntry,
  buildPolicyEvaluationJobOutboxIntents,
  digestPolicyEvaluationRequestDefinition,
  validatePolicyEvaluationSnapshotRecord,
  releaseCandidateReference,
  releasePolicyReference,
  releasePolicySelectionReference,
  releaseReviewerAuthorityReference,
  releaseApprovalReference,
  ReleaseDecisionVerificationBudget,
  StaticEndpointProfileCatalogue,
  StaticEvaluationImplementationRegistrationCatalogue,
  StaticPolicyInstallationBindingResolver,
  StaticProtocolDefinitionCatalogue,
  StaticQualificationPolicyCatalogue,
  StaticRuntimeDefinitionCatalogue,
  recoverPolicyEvaluationJob,
  readCompletePolicyEvaluationSnapshot,
  SystemClock,
} from "@proofstack/core";
import {
  createComparisonRepositoryTestHarness,
  createModelAssuranceRepositoryTestHarness,
  createReleasePolicyRepositoryTestHarness,
  FixedClock,
  policyJobConformanceRequest,
  publishComparisonFixture,
  publishEvaluationFixture,
  releaseCandidateFixture,
  releasePolicyLifecycleFixture,
  releasePolicyRepositoryFixture,
  releasePolicySelectionRepositoryFixture,
  selectionVersion,
  releaseReviewerAuthorityRepositoryFixture,
  authorityVersion,
  releaseApprovalRepositoryFixture,
  approvalVersion,
  approvalRevocation,
  releaseDecisionInputRepositoryFixture,
  decisionInputVersion,
} from "@proofstack/core/testing";
import {
  buildRecordedInteractionFixtureVersionPublishedOutboxIntent,
  buildRegressionDatasetVersionPublishedOutboxIntent,
  buildRegressionFixtureVersionPublishedOutboxIntent,
  PublishRecordedInteractionFixtureVersion,
  PublishRegressionDatasetVersion,
  PublishRegressionFixtureVersion,
  type RegressionVersionPublishedOutboxIntent,
  RevokeRecordedInteractionFixtureContent,
  SecureInteractionFixtureRevocationIdentityGenerator,
} from "@proofstack/datasets";
import {
  createPostgresEvaluationWorker,
  type PostgresEvaluationWorkerRuntime,
} from "@proofstack/evaluation-worker";
import {
  completeWorkflow1Acceptance,
  type PreparedWorkflow1Acceptance,
  prepareWorkflow1Acceptance,
  type Workflow1AcceptanceSummary,
} from "@proofstack/example-workflow-1-acceptance/workflow";
import {
  createPostgresModelEvaluationWorker,
  type PostgresModelEvaluationWorkerRuntime,
} from "@proofstack/model-evaluation-worker";
import {
  assertMigrationsCurrent,
  bootstrapApiKey,
  createOidcBinding,
  createPostgresPool,
  inspectVerifiedMigrationLedger,
  loadBundledMigrations,
  MigrationIntegrityError,
  migrateDatabase,
  PostgresArtifactCatalogRepository,
  PostgresComparisonRepository,
  PostgresConsumerReceiptRepository,
  PostgresEvaluationRepository,
  PostgresEvidenceRepository,
  PostgresModelAssuranceRepository,
  PostgresOidcIdentityRepository,
  PostgresPolicyEvaluationJobControlRepository,
  PostgresPolicyEvaluationJobWorkerRepository,
  PostgresPolicyAcquisitionRepository,
  PostgresPolicyEvaluationResultRepository,
  PostgresPolicySnapshotTransactions,
  PostgresPolicySnapshotRepository,
  createPolicyPostgresPool,
  PostgresProjectionCursorRepository,
  PostgresRegressionVersionRepository,
  PostgresReplayDefinitionRepository,
  PostgresReplayJobControlRepository,
  PostgresReleaseCandidateRepository,
  PostgresReleasePolicyRepository,
  PostgresReleasePolicySelectionRepository,
  PostgresReleaseSelectionInstaller,
  PostgresReleaseReviewerAdministrator,
  type PostgresReleaseReviewerAdministratorResult,
  type PostgresReleaseSelectionInstallerResult,
  PostgresReleaseReviewerAuthorityRepository,
  PostgresReleaseApprovalRepository,
  PostgresReleaseServiceCredentialRepository,
  PostgresReleaseDecisionInputRepository,
  readPostgresHistoricalReleaseDecisionOnClient,
  readPostgresReleaseDecisionReservationsOnClient,
  readPostgresReleaseServiceCredentialOnClient,
  provisionRuntimeRoles,
  withExactScopeTransaction,
  type RuntimeRoleProvisioningOptions,
} from "@proofstack/postgres";
import { sealPolicyEvaluationSnapshot } from "@proofstack/policy-evaluation";
import {
  generateServiceToken,
  generateBrowserSessionCredentials,
  OidcSessionAuthenticator,
  ReleaseMutationAuthenticator,
  hashServiceTokenSecret,
  ServiceTokenAuthenticator,
  InvalidServiceTokenError,
} from "@proofstack/identity";
import { encodeRecoveryObjectInventory, verifyRecoverySet } from "@proofstack/recovery";
import { createS3ArtifactObjectStore, createS3Client } from "@proofstack/s3";
import {
  ProofStackComparisonClient,
  ProofStackEvaluationClient,
  ProofStackModelAssuranceClient,
  ProofStackRegressionClient,
  ProofStackReplayClient,
} from "@proofstack/sdk";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NativePostgresCommandRunner, type PostgresCommand } from "./postgres-command.js";
import {
  createPostgresLogicalBackup,
  restorePostgresLogicalBackup,
} from "./postgres-logical-backup.js";

function requiredTestEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`${name} is required for the recovery integration test`);
  }
  return value;
}

function setEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const databaseUrl = requiredTestEnvironment("PROOFSTACK_TEST_DATABASE_URL");
const postgresToolImage = requiredTestEnvironment("PROOFSTACK_TEST_POSTGRES_TOOL_IMAGE");
const s3AccessKeyId = requiredTestEnvironment("PROOFSTACK_TEST_S3_ACCESS_KEY_ID");
const s3Endpoint = requiredTestEnvironment("PROOFSTACK_TEST_S3_ENDPOINT");
const s3Region = requiredTestEnvironment("PROOFSTACK_TEST_S3_REGION");
const s3SecretAccessKey = requiredTestEnvironment("PROOFSTACK_TEST_S3_SECRET_ACCESS_KEY");
const originalAwsEnvironment = new Map(
  ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"].map((name) => [
    name,
    process.env[name],
  ]),
);

const EXPECTED_TABLES = [
  "proofstack_api_key_credentials",
  "proofstack_artifact_catalog",
  "proofstack_artifact_purge_receipts",
  "proofstack_artifact_tombstones",
  "proofstack_browser_sessions",
  "proofstack_comparison_definitions",
  "proofstack_comparison_evidence_snapshots",
  "proofstack_comparison_lineage",
  "proofstack_comparison_record_registry",
  "proofstack_comparison_records",
  "proofstack_comparison_resource_bindings",
  "proofstack_comparison_results",
  "proofstack_consumer_receipts",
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
  "proofstack_evidence_events",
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
  "proofstack_policy_acquisition_allowances",
  "proofstack_policy_evaluation_attempts",
  "proofstack_policy_evaluation_cancellations",
  "proofstack_policy_evaluation_job_history",
  "proofstack_policy_evaluation_jobs",
  "proofstack_policy_evaluation_requests",
  "proofstack_policy_evaluation_reservations",
  "proofstack_policy_evaluation_results",
  "proofstack_policy_evaluation_snapshot_pages",
  "proofstack_policy_evaluation_snapshots",
  "proofstack_projection_cursors",
  "proofstack_recorded_interaction_fixture_versions",
  "proofstack_recovery_state",
  "proofstack_regression_dataset_members",
  "proofstack_regression_dataset_versions",
  "proofstack_regression_datasets",
  "proofstack_regression_fixture_events",
  "proofstack_regression_fixture_versions",
  "proofstack_regression_fixtures",
  "proofstack_release_approval_controls",
  "proofstack_release_approval_declarations",
  "proofstack_release_approval_revocations",
  "proofstack_release_approval_sources",
  "proofstack_release_approvals",
  "proofstack_release_candidate_lineage",
  "proofstack_release_candidate_registry",
  "proofstack_release_candidate_resources",
  "proofstack_release_candidates",
  "proofstack_release_decision_input_plans",
  "proofstack_release_decision_input_sources",
  "proofstack_release_decision_inputs",
  "proofstack_release_decisions",
  "proofstack_release_policies",
  "proofstack_release_policy_lifecycle_events",
  "proofstack_release_policy_lineage",
  "proofstack_release_policy_registry",
  "proofstack_release_policy_resources",
  "proofstack_release_policy_rule_sources",
  "proofstack_release_policy_rules",
  "proofstack_release_policy_selections",
  "proofstack_release_policy_sources",
  "proofstack_release_reviewer_authorities",
  "proofstack_release_reviewer_basis",
  "proofstack_release_reviewer_declarations",
  "proofstack_release_reviewer_lifecycle",
  "proofstack_release_reviewer_memberships",
  "proofstack_release_reviewer_publications",
  "proofstack_release_reviewer_roots",
  "proofstack_release_selection_lifecycle",
  "proofstack_release_selection_policies",
  "proofstack_release_selection_publications",
  "proofstack_release_selection_publishers",
  "proofstack_release_selection_roots",
  "proofstack_release_service_credentials",
  "proofstack_replay_attempt_events",
  "proofstack_replay_attempts",
  "proofstack_replay_budget_entries",
  "proofstack_replay_budget_entry_dimensions",
  "proofstack_replay_cancellation_acknowledgements",
  "proofstack_replay_cancellation_requests",
  "proofstack_replay_jobs",
  "proofstack_replay_observations",
  "proofstack_replay_plan_boundaries",
  "proofstack_replay_plan_budgets",
  "proofstack_replay_plan_resources",
  "proofstack_replay_plans",
  "proofstack_replay_recovery_events",
  "proofstack_replay_targets",
  "proofstack_replay_usage_measurements",
  "proofstack_schema_migrations",
  "proofstack_target_releases",
] as const;

const runKey = `${Date.now().toString(36)}_${process.pid}`;
const restoredDatabaseName = `proofstack_restore_${runKey}`;
const bucketSuffix = randomUUID();
const recoveryBuckets = {
  backup: `ps-recovery-backup-${bucketSuffix}`,
  restored: `ps-recovery-restored-${bucketSuffix}`,
  source: `ps-recovery-source-${bucketSuffix}`,
} as const;
const scope: EvidenceScope = {
  environmentId: "env_recovery",
  projectId: "prj_recovery",
  tenantId: "ten_recovery",
};
const selectionRecovery = (() => {
  const fixture = releasePolicySelectionRepositoryFixture("recovery_native_selection");
  const original = selectionVersion(
    fixture.original,
    {
      scope,
      candidateTarget: { ...fixture.original.candidateTarget, environmentId: scope.environmentId },
    },
    fixture.original.publishedAt,
  );
  const successor = selectionVersion(
    original,
    {
      selectionVersionId: fixture.successor.selectionVersionId,
      predecessor: releasePolicySelectionReference(original),
      effectiveAt: fixture.successor.effectiveAt,
    },
    fixture.successor.publishedAt,
  );
  return {
    original,
    successor,
    event: {
      ...fixture.supersession,
      scope,
      selection: releasePolicySelectionReference(original),
      successor: releasePolicySelectionReference(successor),
    },
  };
})();
const reviewerRecovery = (() => {
  const fixture = releaseReviewerAuthorityRepositoryFixture("recovery_native_reviewer");
  const original = authorityVersion(fixture.original, { scope }, fixture.original.publishedAt);
  const successor = authorityVersion(
    original,
    {
      authorityVersionId: fixture.successor.authorityVersionId,
      predecessor: releaseReviewerAuthorityReference(original),
      effectiveAt: fixture.successor.effectiveAt,
    },
    fixture.successor.publishedAt,
  );
  return {
    original,
    successor,
    event: {
      ...fixture.supersession,
      scope,
      authority: releaseReviewerAuthorityReference(original),
      successor: releaseReviewerAuthorityReference(successor),
    },
  };
})();
const approvalRecovery = (() => {
  const fixture = releaseApprovalRepositoryFixture("recovery_native_approval");
  const original = approvalVersion(fixture.original, { subject: { ...fixture.subject, scope } });
  const successor = approvalVersion(fixture.successor, {
    subject: original.subject,
    supersedes: releaseApprovalReference(original),
  });
  const exception = approvalVersion(original, {
    approvalId: "approval_recovery_native_exception",
    kind: "rule_exception",
    action: "approve",
    conditions: ["Synthetic recovery condition."],
    declaredConflicts: ["Synthetic recovery conflict."],
    compensatingControls: [
      {
        artifactId: "artifact_recovery_declared_control",
        sha256: "a".repeat(64),
        classification: "internal",
        mediaType: "application/json",
        sizeBytes: 1,
      },
    ],
  });
  const revocation = approvalRevocation(fixture.revocation, {
    scope,
    approval: releaseApprovalReference(exception),
  });
  return { original, successor, exception, revocation };
})();
const decisionInputRecovery = releaseDecisionInputRepositoryFixture("recovery_native_input", scope);
const decisionHistoryRecovery = (() => {
  const { request } = decisionInputRecovery;
  const definition = ReleaseDecisionDefinitionSchema.parse({
    decisionId: "decision_recovery_native",
    scope,
    input: {
      decisionInputRequestId: request.decisionInputRequestId,
      definitionSha256: request.definitionSha256,
    },
    candidate: request.candidate,
    selection: request.selection,
    mode: request.mode,
    selectionState: "current",
    authoritySnapshot: {
      authoritySnapshotId: "snapshot_recovery_native_authority",
      definitionSha256: "b".repeat(64),
    },
    algorithm: {
      id: "proofstack.accountable-release-decision",
      version: RELEASE_DECISION_ALGORITHM_VERSION,
    },
    publisher: request.publisher,
    decidedAt: request.createdAt,
    expiresAt: request.expiresAt,
    rationale: "Retain a historical hold pending the original evaluations.",
    disposition: "hold",
    policies: request.evaluations.map((plan) => ({
      policy: plan.request.policy,
      request: {
        evaluationRequestId: plan.request.evaluationRequestId,
        definitionSha256: plan.requestSha256,
      },
      mode: plan.mode,
      state: "unavailable",
      reason: "request_missing",
    })),
  });
  const canonical = Buffer.from(encodeReleaseDecisionDefinition({ scope, definition }));
  const reference = {
    decisionId: definition.decisionId,
    definitionSha256: createHash("sha256").update(canonical).digest("hex"),
  };
  return {
    reference,
    canonical: canonical.toString("utf8"),
    record: {
      ...definition,
      definitionSha256: reference.definitionSha256,
      schemaVersion: RELEASE_DECISION_SCHEMA_VERSION,
    },
  };
})();
let decisionInputReservationReceipts: unknown;
async function readDecisionInputReservationReceipts(pool: Pool) {
  return (
    await pool.query(
      `SELECT ordinal,request_id,request_sha256,reservation_profile,reserved_at_lexical,reserved_at_key::text
    FROM public.proofstack_release_decision_input_plans WHERE tenant_id=$1 AND input_id=$2 ORDER BY ordinal`,
      [scope.tenantId, decisionInputRecovery.request.decisionInputRequestId],
    )
  ).rows;
}
// Disposable fixture secrets remain in this process; backup state contains only native verifiers.
const serviceRecoveryTokens = [generateServiceToken(), generateServiceToken()];
const serviceRecoveryIds = [
  "credential_recovery_service_active",
  "credential_recovery_service_revoked",
];
const serviceRecoveryStates: Awaited<
  ReturnType<typeof readPostgresReleaseServiceCredentialOnClient>
>[] = [];
const workflowNamespace = `rec${randomUUID().replaceAll("-", "").slice(0, 16)}`;
const workflowScope: EvidenceScope = {
  environmentId: `env_${workflowNamespace}_primary`,
  projectId: `prj_${workflowNamespace}_primary`,
  tenantId: `ten_${workflowNamespace}`,
};
const traceId = "9bf92f3577b34da6a3ce929d0e0e4736";
const availableArtifactId = "art_recovery_available";
const expiringArtifactId = "art_recovery_expiring";
const purgedArtifactId = "art_recovery_purged";
const artifactKeyId = "key_recovery_primary";
const rotatedArtifactKeyId = "key_recovery_rotated";
const artifactKeyMaterial = Buffer.alloc(32, 29);
const rotatedArtifactKeyMaterial = Buffer.alloc(32, 37);
const workflowArtifactKeyId = `key_${workflowNamespace}`;
const workflowArtifactKey = Buffer.alloc(32, 47).toString("base64url");
const availableArtifactContent = Buffer.from(
  JSON.stringify({ evidence: "coordinated recovery", status: "available" }),
  "utf8",
);
const expiringArtifactContent = Buffer.from(
  JSON.stringify({ evidence: "precise retention recovery", status: "available" }),
  "utf8",
);
const s3Connection = {
  allowInsecureLoopback: true,
  credentials: { accessKeyId: s3AccessKeyId, secretAccessKey: s3SecretAccessKey },
  endpoint: s3Endpoint,
  forcePathStyle: true,
  region: s3Region,
};
const sourcePool = new Pool({
  connectionString: databaseUrl,
  max: 4,
  connectionTimeoutMillis: 500,
});
const bucketClient = createS3Client(s3Connection);
const sourceObjects = createS3ArtifactObjectStore({
  ...s3Connection,
  bucket: recoveryBuckets.source,
});
const backupObjects = createS3ArtifactObjectStore({
  ...s3Connection,
  bucket: recoveryBuckets.backup,
});
const restoredObjects = createS3ArtifactObjectStore({
  ...s3Connection,
  bucket: recoveryBuckets.restored,
});
const runtimePools: Pool[] = [];
const temporaryDirectories: string[] = [];
const managedRoles: string[] = [];
const createdBuckets = new Set<string>();
const trackedObjectKeys = new Set<string>();
let restoredPool: Pool;
let restoredDatabaseUrl: string;
let workflowRecoverySummary: Workflow1AcceptanceSummary | undefined;
let releaseCandidateRecoveryState:
  | {
      readonly candidate: ReleaseCandidate;
      readonly successor: ReleaseCandidate;
    }
  | undefined;
let releasePolicyRecoveryState:
  | {
      readonly policy: ReleasePolicy;
      readonly successor: ReleasePolicy;
      readonly supersession: ReleasePolicyLifecycleEvent;
    }
  | undefined;
let regressionCatalogState:
  | {
      readonly datasetChild: RegressionDatasetVersion;
      readonly datasetRoot: RegressionDatasetVersion;
      readonly fixtureChild: RegressionFixtureVersion;
      readonly fixtureRoot: RegressionFixtureVersion;
      readonly secondFixtureRoot: RegressionFixtureVersion;
    }
  | undefined;
let recordedRecoveryState:
  | {
      readonly afterRestoreContent: ReadonlyMap<string, Uint8Array>;
      readonly afterRestoreManifest: InteractionCaptureManifest;
      readonly availableContent: ReadonlyMap<string, Uint8Array>;
      readonly availableVersion: RecordedInteractionFixtureVersion;
      readonly revokedVersion: RecordedInteractionFixtureVersion;
    }
  | undefined;
let replayRecoveryState:
  | {
      readonly queuedJobId: string;
      readonly runningJobId: string;
      readonly sourceFence: ReturnType<typeof ReplayWorkerMutationFenceSchema.parse>;
      readonly sourceJob: ReturnType<typeof ReplayJobSchema.parse>;
    }
  | undefined;

function quotedIdentifier(value: string): string {
  if (!/^[a-z][a-z0-9_]{2,62}$/u.test(value)) throw new Error("Unsafe PostgreSQL identifier");
  return `"${value}"`;
}

class DockerPostgresCommandRunner extends NativePostgresCommandRunner {
  override async run(command: PostgresCommand) {
    const paths = command.arguments
      .map((argument) =>
        argument.startsWith("--file=") ? argument.slice("--file=".length) : argument,
      )
      .filter((argument) => isAbsolute(argument));
    const directories = [...new Set(paths.map((path) => dirname(path)))];
    if (directories.some((directory) => directory.includes(","))) {
      throw new Error("Docker recovery test path cannot contain a comma");
    }
    const postgresEnvironment = Object.entries(command.environment).filter(([name]) =>
      name.startsWith("PG"),
    );
    postgresEnvironment.sort(([left], [right]) => left.localeCompare(right));
    if (postgresEnvironment.some(([, value]) => /[\r\n]/u.test(value))) {
      throw new Error("Docker recovery test environment cannot contain newlines");
    }
    const environmentPath = join(tmpdir(), `proofstack-pg-env-${randomUUID()}`);
    await writeFile(
      environmentPath,
      `${postgresEnvironment.map(([name, value]) => `${name}=${value}`).join("\n")}\n`,
      { flag: "wx", mode: 0o600 },
    );
    try {
      return await super.run({
        arguments: [
          "run",
          "--rm",
          "--network=host",
          `--entrypoint=${command.executable}`,
          `--env-file=${environmentPath}`,
          ...directories.flatMap((directory) => [
            "--mount",
            `type=bind,source=${directory},target=${directory}`,
          ]),
          postgresToolImage,
          ...command.arguments,
        ],
        environment: command.environment,
        executable: "docker",
        ...(command.timeoutMs === undefined ? {} : { timeoutMs: command.timeoutMs }),
      });
    } finally {
      await unlink(environmentPath);
    }
  }
}

interface WorkflowRuntime {
  readonly apiUrl: string;
  readonly comparisonClient: ProofStackComparisonClient;
  readonly evaluationClient: ProofStackEvaluationClient;
  readonly evaluationWorker: PostgresEvaluationWorkerRuntime;
  readonly modelClient: ProofStackModelAssuranceClient;
  readonly modelWorker: PostgresModelEvaluationWorkerRuntime;
  readonly regressionClient: ProofStackRegressionClient;
  readonly replayClient: ProofStackReplayClient;
  readonly selectApiPrincipal: (principal: PrincipalContext) => void;
  close(): Promise<void>;
}

function workflowRuntimeRoleOptions(stage: "restored" | "source") {
  const nonce = randomUUID().replaceAll("-", "").slice(0, 8);
  const credentials = (purpose: string) => ({
    name: `ps_w1_${stage}_${purpose}_${nonce}`,
    password: randomUUID(),
  });
  const roles = {
    api: credentials("api"),
    artifact: credentials("artifact"),
    consumer: credentials("consumer"),
    evaluationWorker: credentials("evaluation"),
    humanReviewer: credentials("human"),
    identity: credentials("identity"),
    modelEvaluationWorker: credentials("model"),
    policyAuthor: credentials("policy"),
    policyEvaluationControl: credentials("policy_control"),
    policyEvaluator: credentials("policy_evaluator"),
    releaseAuthority: credentials("release_authority"),
    reviewerAuthority: credentials("reviewer_authority"),
    publisher: credentials("publisher"),
    replayWorker: credentials("replay"),
  } satisfies RuntimeRoleProvisioningOptions;
  managedRoles.push(...Object.values(roles).map(({ name }) => name));
  return roles;
}

const installerRecoveryCredentials = generateBrowserSessionCredentials();
const installerRecoveryIntent = (() => {
  const {
    schemaVersion: _version,
    definitionSha256: _hash,
    publishedAt: _at,
    publishedByPrincipalId: _publisher,
    scope: _scope,
    issuerPrincipalId: _issuer,
    ...intent
  } = releasePolicySelectionRepositoryFixture("recovery_authenticated_installer").original;
  return {
    ...intent,
    mode: "observation_only" as const,
    policies: [],
    candidateTarget: { ...intent.candidateTarget, environmentId: scope.environmentId },
    effectiveAt: "2026-01-01T00:00:00.000001Z",
    expiresAt: "2099-01-01T00:00:00.000001Z",
  };
})();
let installerRecoveryOriginal: PostgresReleaseSelectionInstallerResult;
let installerRecoveryWithdrawal: PostgresReleaseSelectionInstallerResult;
async function exerciseAuthenticatedInstallerRecovery(
  owner: Pool,
  administrativeUrl: string,
  credential: { readonly name: string; readonly password: string },
  restored: boolean,
) {
  const repository = new PostgresOidcIdentityRepository(owner);
  if (!restored) {
    await createOidcBinding(owner, {
      actorPrincipalId: "usr_recovery",
      bindingId: "oid_recovery_installer",
      capabilities: ["release:selection:manage"],
      issuer: "https://installer.recovery.example",
      principalId: "usr_recovery_installer",
      resourceScope: { mode: "tenant" },
      roles: ["member"],
      subject: "recovery-installer",
      tenantId: scope.tenantId,
    });
    await repository.create({
      bindingId: "oid_recovery_installer",
      sessionId: "ses_recovery_installer",
      ...installerRecoveryCredentials,
      absoluteLifetimeSeconds: 3600,
      idleLifetimeSeconds: 1800,
    });
  }
  const pool = createPolicyPostgresPool({
    connectionString: databaseUrlForRole(administrativeUrl, credential),
    maxConnections: 1,
    onIdleError: (error) => {
      throw error;
    },
  });
  try {
    const service = new PostgresReleaseSelectionInstaller(
      pool,
      new ReleaseMutationAuthenticator(new OidcSessionAuthenticator(repository)),
    );
    const credentials = {
      scope,
      sessionToken: installerRecoveryCredentials.sessionToken,
      csrfToken: installerRecoveryCredentials.csrfToken,
      requestId: restored ? "request_installer_restored" : "request_installer_source",
    };
    const original = await service.publishSelection(credentials, installerRecoveryIntent);
    if (!("selectionVersionId" in original.record))
      throw new Error("Expected original installed selection");
    const withdrawal = await service.publishLifecycle(credentials, {
      eventId: "event_recovery_authenticated_withdrawal",
      kind: "withdrawn",
      selection: releasePolicySelectionReference(original.record),
      reason: "Withdraw the exact authenticated recovery selection.",
    });
    if (restored) {
      expect(original.created).toBe(false);
      expect(withdrawal.created).toBe(false);
      expect(original.record).toEqual(installerRecoveryOriginal.record);
      expect(original.publication).toEqual(installerRecoveryOriginal.publication);
      expect(withdrawal.record).toEqual(installerRecoveryWithdrawal.record);
      expect(withdrawal.publication).toEqual(installerRecoveryWithdrawal.publication);
    } else {
      installerRecoveryOriginal = original;
      installerRecoveryWithdrawal = withdrawal;
    }
  } finally {
    await pool.end();
  }
}

const reviewerAdministratorRecoveryCredentials = generateBrowserSessionCredentials();
const reviewerAdministratorRecoveryIntent = (() => {
  const {
    schemaVersion: _v,
    definitionSha256: _hash,
    publishedAt: _at,
    publishedByPrincipalId: _publisher,
    scope: _scope,
    issuerPrincipalId: _issuer,
    ...intent
  } = releaseReviewerAuthorityRepositoryFixture("recovery_authenticated_reviewer").original;
  return { ...intent, expiresAt: "2099-01-01T00:00:00.000001Z" };
})();
let reviewerAdministratorRecoveryReceipts: PostgresReleaseReviewerAdministratorResult[];
async function exerciseAuthenticatedReviewerRecovery(
  owner: Pool,
  administrativeUrl: string,
  credential: { readonly name: string; readonly password: string },
  restored: boolean,
) {
  const repository = new PostgresOidcIdentityRepository(owner);
  if (!restored) {
    await createOidcBinding(owner, {
      actorPrincipalId: "usr_recovery",
      bindingId: "oid_recovery_reviewer_admin",
      capabilities: ["approval:authority:manage"],
      issuer: "https://reviewer-admin.recovery.example",
      principalId: "usr_recovery_reviewer_admin",
      resourceScope: { mode: "tenant" },
      roles: ["member"],
      subject: "recovery-reviewer-administrator",
      tenantId: scope.tenantId,
    });
    await repository.create({
      bindingId: "oid_recovery_reviewer_admin",
      sessionId: "ses_recovery_reviewer_admin",
      ...reviewerAdministratorRecoveryCredentials,
      absoluteLifetimeSeconds: 3600,
      idleLifetimeSeconds: 1800,
    });
  }
  const pool = createPolicyPostgresPool({
    connectionString: databaseUrlForRole(administrativeUrl, credential),
    maxConnections: 1,
    onIdleError: (error) => {
      throw error;
    },
  });
  try {
    const service = new PostgresReleaseReviewerAdministrator(
      pool,
      new ReleaseMutationAuthenticator(new OidcSessionAuthenticator(repository)),
    );
    const credentials = {
      scope,
      sessionToken: reviewerAdministratorRecoveryCredentials.sessionToken,
      csrfToken: reviewerAdministratorRecoveryCredentials.csrfToken,
      requestId: restored ? "request_reviewer_admin_restored" : "request_reviewer_admin_source",
    };
    const original = await service.publishReviewerAuthority(
      credentials,
      reviewerAdministratorRecoveryIntent,
    );
    if (!("authorityVersionId" in original.record))
      throw new Error("Expected original reviewer declaration");
    const successor = await service.publishReviewerAuthority(credentials, {
      ...reviewerAdministratorRecoveryIntent,
      authorityVersionId: "version_recovery_authenticated_reviewer_b",
      predecessor: releaseReviewerAuthorityReference(original.record),
    });
    if (!("authorityVersionId" in successor.record))
      throw new Error("Expected successor reviewer declaration");
    const supersession = await service.publishReviewerAuthorityLifecycle(credentials, {
      eventId: "event_recovery_authenticated_reviewer_superseded",
      kind: "superseded",
      authority: releaseReviewerAuthorityReference(original.record),
      successor: releaseReviewerAuthorityReference(successor.record),
      reason: "Supersede this exact authenticated reviewer declaration.",
    });
    const revocation = await service.publishReviewerAuthorityLifecycle(credentials, {
      eventId: "event_recovery_authenticated_reviewer_revoked",
      kind: "revoked",
      authority: releaseReviewerAuthorityReference(successor.record),
      reason: "Revoke this exact authenticated reviewer successor.",
    });
    const receipts = [original, successor, supersession, revocation];
    if (restored) {
      expect(receipts.every((receipt) => receipt.created === false)).toBe(true);
      expect(receipts.map(({ record, publication }) => ({ record, publication }))).toEqual(
        reviewerAdministratorRecoveryReceipts.map(({ record, publication }) => ({
          record,
          publication,
        })),
      );
    } else {
      expect(receipts.every((receipt) => receipt.created === true)).toBe(true);
      reviewerAdministratorRecoveryReceipts = receipts;
    }
  } finally {
    await pool.end();
  }
}

function databaseUrlForRole(
  administrativeUrl: string,
  role: { readonly name: string; readonly password: string },
): string {
  const value = new URL(administrativeUrl);
  value.username = role.name;
  value.password = role.password;
  return value.toString();
}

function workflowControlPrincipal(): PrincipalContext {
  return {
    authentication: { authenticatedAt: new Date().toISOString(), method: "development" },
    capabilities: [
      "project:read",
      "project:manage",
      "evidence:ingest",
      "evidence:read",
      "artifact:write",
      "artifact:read",
      "artifact:read:restricted",
      "artifact:delete",
      "dataset:read",
      "dataset:manage",
      "replay:read",
      "replay:run",
      "replay:cancel",
      "replay:manage",
      "evaluation:read",
      "evaluation:run",
      "evaluation:model:run",
      "evaluation:human:review",
      "evaluation:manage",
      "comparison:read",
      "comparison:manage",
    ],
    principalId: `usr_${workflowNamespace}`,
    principalType: "user",
    requestId: `req_${workflowNamespace}`,
    resourceScope: {
      mode: "restricted",
      projects: [
        { environmentIds: [workflowScope.environmentId], projectId: workflowScope.projectId },
      ],
    },
    roles: ["owner"],
    tenantId: workflowScope.tenantId,
  };
}

async function createWorkflowRuntime(
  administrativeUrl: string,
  roles: RuntimeRoleProvisioningOptions,
  artifactBucket: string,
  runtimeName: string,
): Promise<WorkflowRuntime> {
  const clock = new SystemClock();
  const controlPrincipal = workflowControlPrincipal();
  let selectedPrincipal = controlPrincipal;
  const controlPool = createPostgresPool({
    applicationName: `proofstack-recovery-${runtimeName}-assurance-control`,
    connectionString: databaseUrlForRole(administrativeUrl, roles.api),
    maxConnections: 2,
    onIdleError: (error) => {
      throw error;
    },
  });
  const executionPool = createPostgresPool({
    applicationName: `proofstack-recovery-${runtimeName}-assurance-execution`,
    connectionString: databaseUrlForRole(administrativeUrl, roles.modelEvaluationWorker),
    maxConnections: 2,
    onIdleError: (error) => {
      throw error;
    },
  });
  const humanPool = createPostgresPool({
    applicationName: `proofstack-recovery-${runtimeName}-assurance-human`,
    connectionString: databaseUrlForRole(administrativeUrl, roles.humanReviewer),
    maxConnections: 2,
    onIdleError: (error) => {
      throw error;
    },
  });
  const assuranceRepository = new AuthoritySplitModelAssuranceRepository({
    control: new PostgresModelAssuranceRepository(controlPool),
    execution: new PostgresModelAssuranceRepository(executionPool),
    humanReview: new PostgresModelAssuranceRepository(humanPool),
  });
  const apiConfig: ApiConfig = {
    authMode: "development",
    environment: "test",
    host: "127.0.0.1",
    logLevel: "silent",
    otlp: { compressedBodyLimitBytes: 1_048_576, decompressedBodyLimitBytes: 1_048_576 },
    port: 4318,
    storage: {
      artifacts: {
        activeKeyId: workflowArtifactKeyId,
        allowInsecureLoopback: true,
        bucket: artifactBucket,
        endpoint: s3Endpoint,
        forcePathStyle: true,
        keys: { [workflowArtifactKeyId]: workflowArtifactKey },
        mode: "s3_local_keyring",
        region: s3Region,
      },
      databaseUrl: databaseUrlForRole(administrativeUrl, roles.api),
      mode: "postgres",
      policyAuthorDatabaseUrl: databaseUrlForRole(administrativeUrl, roles.policyAuthor),
      policyEvaluationControlDatabaseUrl: databaseUrlForRole(
        administrativeUrl,
        roles.policyEvaluationControl!,
      ),
    },
  };
  const app = await createApp(apiConfig, {
    authenticator: { authenticate: async () => structuredClone(selectedPrincipal) },
    clock,
    modelAssuranceRepository: assuranceRepository,
  });
  let evaluationWorker: PostgresEvaluationWorkerRuntime | undefined;
  let modelWorker: PostgresModelEvaluationWorkerRuntime | undefined;
  try {
    const apiUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    evaluationWorker = await createPostgresEvaluationWorker({
      clock,
      databaseUrl: databaseUrlForRole(administrativeUrl, roles.evaluationWorker),
      onIdleError: (error) => {
        throw error;
      },
    });
    modelWorker = await createPostgresModelEvaluationWorker({
      clock,
      databaseUrl: databaseUrlForRole(administrativeUrl, roles.modelEvaluationWorker),
      onIdleError: (error) => {
        throw error;
      },
    });
    const clientOptions = {
      authentication: { mode: "development" as const },
      endpoint: apiUrl,
      environmentId: workflowScope.environmentId,
      projectId: workflowScope.projectId,
      timeoutMs: 20_000,
    };
    return {
      apiUrl,
      close: async () => {
        await Promise.all([
          app.close(),
          evaluationWorker?.close(),
          modelWorker?.close(),
          controlPool.end(),
          executionPool.end(),
          humanPool.end(),
        ]);
      },
      comparisonClient: new ProofStackComparisonClient(clientOptions),
      evaluationClient: new ProofStackEvaluationClient(clientOptions),
      evaluationWorker,
      modelClient: new ProofStackModelAssuranceClient(clientOptions),
      modelWorker,
      regressionClient: new ProofStackRegressionClient(clientOptions),
      replayClient: new ProofStackReplayClient(clientOptions),
      selectApiPrincipal: (principal) => {
        selectedPrincipal = principal;
      },
    };
  } catch (error) {
    await Promise.allSettled([
      app.close(),
      evaluationWorker?.close(),
      modelWorker?.close(),
      controlPool.end(),
      executionPool.end(),
      humanPool.end(),
    ]);
    throw error;
  }
}

async function verifyWorkflowReadBack(
  summary: Workflow1AcceptanceSummary,
  runtime: WorkflowRuntime,
): Promise<void> {
  const predecessor = await runtime.regressionClient.readFixtureVersion(
    summary.durableReplay.predecessor,
  );
  expect(predecessor.version.definitionSha256).toBe(
    summary.durableReplay.predecessor.definitionSha256,
  );
  const fixture = await runtime.regressionClient.readRecordedInteractionFixtureMetadata(
    summary.durableReplay.fixture,
  );
  expect(fixture.version.definitionSha256).toBe(summary.durableReplay.fixture.definitionSha256);
  const dataset = await runtime.regressionClient.readDatasetVersion(summary.durableReplay.dataset);
  expect(dataset.version.definitionSha256).toBe(summary.durableReplay.dataset.definitionSha256);

  for (const job of Object.values(summary.durableReplay.jobs)) {
    const persisted = await runtime.replayClient.readReplayJob({ jobId: job.jobId });
    expect(persisted.snapshot.job.status).toBe(job.status);
  }
  const plan = await runtime.replayClient.readReplayPlan(summary.durableReplay.replayPlan);
  expect(plan.plan.definitionSha256).toBe(summary.durableReplay.replayPlan.definitionSha256);
  const release = await runtime.replayClient.readTargetRelease(summary.durableReplay.targetRelease);
  expect(release.release.definitionSha256).toBe(
    summary.durableReplay.targetRelease.definitionSha256,
  );

  for (const reference of summary.evaluation.readBack.records) {
    const persisted = await runtime.evaluationClient.readRecord(reference);
    expect(persisted.result.kind).toBe(reference.kind);
    expect(persisted.result.record.definitionSha256).toBe(reference.definitionSha256);
  }
  for (const reference of summary.modelAssurance.readBack.evaluationRecords) {
    const persisted = await runtime.evaluationClient.readRecord(reference);
    expect(persisted.result.kind).toBe(reference.kind);
    expect(persisted.result.record.definitionSha256).toBe(reference.definitionSha256);
  }
  for (const reference of summary.modelAssurance.readBack.modelRecords) {
    const persisted = await runtime.modelClient.readRecord(reference);
    expect(persisted.result.kind).toBe(reference.kind);
    expect(persisted.result.record.definitionSha256).toBe(reference.definitionSha256);
  }
  for (const reference of summary.verifiedComparisonRecords) {
    const persisted = await runtime.comparisonClient.readRecord(reference);
    expect(persisted.result.kind).toBe(reference.kind);
    expect(persisted.result.record.definitionSha256).toBe(reference.definitionSha256);
  }

  const resultArtifact = summary.durableReplay.jobs.success.evidenceReference.result;
  const content = await runtime.regressionClient.readArtifactContent({
    artifactId: resultArtifact.artifactId,
  });
  expect(content.content.byteLength).toBe(resultArtifact.sizeBytes);
  expect(content.sha256).toBe(resultArtifact.sha256);

  const traceResponse = await fetch(
    new URL(
      `/v1/projects/${workflowScope.projectId}/environments/${workflowScope.environmentId}/traces/${summary.durableReplay.traceId}`,
      runtime.apiUrl,
    ),
    { headers: { accept: "application/json" }, redirect: "manual" },
  );
  expect(traceResponse.status).toBe(200);
  const trace = TraceResponseSchema.parse(await traceResponse.json());
  expect(trace.events.map(({ evidence }) => evidence.kind).sort()).toEqual([
    "agent.run",
    "model.generate",
    "tool.execute",
  ]);
  expect(summary.result.comparability).toEqual({
    reasons: ["unresolved_critical_counterevidence"],
    status: "incomparable",
  });
}

function sha256(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function proofstackRevision(): string {
  const revision = Reflect.get(process.env, "GITHUB_SHA");
  return typeof revision === "string" && /^[0-9a-f]{40}$/u.test(revision)
    ? revision
    : "0".repeat(40);
}

function artifactPrincipal(tenantId = scope.tenantId): PrincipalContext {
  return {
    authentication: {
      authenticatedAt: "2026-08-28T03:00:00.000Z",
      credentialId: "key_recovery_rehearsal",
      method: "api_key",
    },
    capabilities: [
      "artifact:delete",
      "artifact:read",
      "artifact:read:restricted",
      "artifact:write",
    ],
    principalId: "wrk_recovery_rehearsal",
    principalType: "workload",
    requestId: "req_recovery_rehearsal",
    resourceScope: {
      mode: "restricted",
      projects: [{ environmentIds: [scope.environmentId], projectId: scope.projectId }],
    },
    roles: ["admin"],
    tenantId,
  };
}

function regressionPrincipal(tenantId = scope.tenantId): PrincipalContext {
  return {
    authentication: {
      authenticatedAt: "2026-08-28T03:00:00.000Z",
      method: "development",
    },
    capabilities: ["artifact:delete", "dataset:manage", "evidence:read"],
    principalId: "usr_recovery_regression",
    principalType: "user",
    requestId: "req_recovery_regression",
    resourceScope: { mode: "tenant" },
    roles: ["owner"],
    tenantId,
  };
}

async function seedRecoverableArtifacts(
  artifactRepository: PostgresArtifactCatalogRepository,
): Promise<{
  readonly afterRestore: {
    readonly content: ReadonlyMap<string, Uint8Array>;
    readonly manifest: InteractionCaptureManifest;
  };
  readonly available: {
    readonly content: ReadonlyMap<string, Uint8Array>;
    readonly manifest: InteractionCaptureManifest;
    readonly rotatedArtifactId: string;
  };
  readonly revoked: {
    readonly content: ReadonlyMap<string, Uint8Array>;
    readonly manifest: InteractionCaptureManifest;
  };
}> {
  const identities = new SecureArtifactIdentityGenerator();
  const principal = artifactPrincipal();
  const keys = {
    [artifactKeyId]: artifactKeyMaterial,
    [rotatedArtifactKeyId]: rotatedArtifactKeyMaterial,
  };
  const store = async (input: {
    readonly artifactId: string;
    readonly classification: "confidential" | "internal" | "restricted";
    readonly content: Uint8Array;
    readonly keyId: string;
    readonly mediaType: string;
    readonly retention?: ReserveArtifactRequest["retention"];
  }): Promise<void> => {
    const cipher = new ArtifactCipher(new LocalArtifactKeyring({ activeKeyId: input.keyId, keys }));
    const reserve = new ReserveArtifact({
      catalog: artifactRepository,
      clock: { now: () => new Date("2026-08-28T03:00:00.000Z") },
      encryption: cipher,
      identities,
    });
    const upload = new UploadArtifact({
      catalog: artifactRepository,
      clock: { now: () => new Date("2026-08-28T03:01:00.000Z") },
      encryption: cipher,
      inspection: new StrictArtifactContentInspector(),
      objects: sourceObjects,
    });
    await reserve.execute({
      environmentId: scope.environmentId,
      principal,
      projectId: scope.projectId,
      request: {
        artifactId: input.artifactId,
        classification: input.classification,
        mediaType: input.mediaType,
        redaction: { status: "not_required" },
        retention: input.retention ?? { mode: "retain" },
        sha256: sha256(input.content),
        sizeBytes: input.content.byteLength,
      },
    });
    await upload.execute({
      artifactId: input.artifactId,
      content: input.content,
      environmentId: scope.environmentId,
      principal,
      projectId: scope.projectId,
    });
    const entry = await artifactRepository.find(scope, input.artifactId);
    if (!entry) throw new Error(`Recovery artifact ${input.artifactId} is missing after upload`);
    trackedObjectKeys.add(entry.objectKey);
  };

  await store({
    artifactId: availableArtifactId,
    classification: "internal",
    content: availableArtifactContent,
    keyId: artifactKeyId,
    mediaType: "application/json",
  });
  // Build provenance uses the retained artifact; expiry precision needs its own fixture.
  await store({
    artifactId: expiringArtifactId,
    classification: "internal",
    content: expiringArtifactContent,
    keyId: artifactKeyId,
    mediaType: "application/json",
    retention: {
      mode: "expire",
      expiresAt: "9999-09-28T12:00:00.000000000000000000000000000001+09:00",
    },
  });
  await store({
    artifactId: purgedArtifactId,
    classification: "confidential",
    content: Buffer.from(
      JSON.stringify({ evidence: "must remain deleted", status: "purged" }),
      "utf8",
    ),
    keyId: artifactKeyId,
    mediaType: "application/json",
  });
  await new TombstoneArtifact({
    catalog: artifactRepository,
    clock: { now: () => new Date("2026-08-28T03:02:00.000Z") },
    identities,
  }).execute({
    artifactId: purgedArtifactId,
    environmentId: scope.environmentId,
    principal,
    projectId: scope.projectId,
    request: { reason: "Recovery rehearsal deletion evidence" },
  });
  await new PurgeArtifact({
    catalog: artifactRepository,
    clock: { now: () => new Date("2026-08-28T03:03:00.000Z") },
    identities,
    objects: sourceObjects,
  }).execute({
    artifactId: purgedArtifactId,
    environmentId: scope.environmentId,
    principal,
    projectId: scope.projectId,
  });

  const vectorDocument = JSON.parse(
    await readFile(
      new URL(
        "../../../packages/datasets/vectors/interaction-fixture-definition-v2.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as {
    readonly vectors: readonly {
      readonly input: RecordedInteractionFixtureVersionDefinition;
    }[];
  };
  const vectorDefinition = RecordedInteractionFixtureVersionDefinitionSchema.parse(
    vectorDocument.vectors[0]?.input,
  );
  const buildCapture = (
    variant: "after_restore" | "available" | "revoked",
  ): {
    readonly content: ReadonlyMap<string, Uint8Array>;
    readonly manifest: InteractionCaptureManifest;
  } => {
    const remappedIds = new Map(
      vectorDefinition.interactionCapture.artifacts.map((binding) => [
        binding.contentReference.artifactId,
        `${binding.contentReference.artifactId}_${variant}`,
      ]),
    );
    const remap = (artifactId: string): string => {
      const remapped = remappedIds.get(artifactId);
      if (!remapped) throw new Error(`Recovery capture artifact ${artifactId} is not declared`);
      return remapped;
    };
    const content = new Map(
      vectorDefinition.interactionCapture.artifacts.map((binding) => {
        const artifactId = remap(binding.contentReference.artifactId);
        return [
          artifactId,
          Buffer.from(JSON.stringify({ artifactId, recovery: true, variant }), "utf8"),
        ] as const;
      }),
    );
    const digests = new Map(
      [...content].map(([artifactId, value]) => [artifactId, sha256(value)] as const),
    );
    const artifacts = vectorDefinition.interactionCapture.artifacts.map((binding, index) => {
      const artifactId = remap(binding.contentReference.artifactId);
      const value = content.get(artifactId);
      if (!value) throw new Error(`Recovery capture content ${artifactId} is missing`);
      const classification =
        variant === "revoked"
          ? ("confidential" as const)
          : (["internal", "confidential", "restricted"] as const)[index % 3];
      if (!classification) throw new Error("Recovery capture classification is missing");
      return {
        ...binding,
        contentReference: {
          ...binding.contentReference,
          artifactId,
          classification,
          sha256: sha256(value),
          sizeBytes: value.byteLength,
        },
      };
    });
    const interactions = vectorDefinition.interactionCapture.interactions.map((interaction) => {
      if (interaction.kind === "model") {
        return {
          ...interaction,
          attempts: interaction.attempts.map((attempt) => ({
            ...attempt,
            artifacts: {
              inputMessagesArtifactId: remap(attempt.artifacts.inputMessagesArtifactId),
              ...(attempt.artifacts.outputMessagesArtifactId
                ? {
                    outputMessagesArtifactId: remap(attempt.artifacts.outputMessagesArtifactId),
                  }
                : {}),
              ...(attempt.artifacts.promptVariablesArtifactId
                ? {
                    promptVariablesArtifactId: remap(attempt.artifacts.promptVariablesArtifactId),
                  }
                : {}),
              providerConfigurationArtifactId: remap(
                attempt.artifacts.providerConfigurationArtifactId,
              ),
              providerRequestArtifactId: remap(attempt.artifacts.providerRequestArtifactId),
              ...(attempt.artifacts.providerResponseArtifactId
                ? {
                    providerResponseArtifactId: remap(attempt.artifacts.providerResponseArtifactId),
                  }
                : {}),
              ...(attempt.artifacts.streamingFramesArtifactId
                ? {
                    streamingFramesArtifactId: remap(attempt.artifacts.streamingFramesArtifactId),
                  }
                : {}),
              ...(attempt.artifacts.systemInstructionsArtifactId
                ? {
                    systemInstructionsArtifactId: remap(
                      attempt.artifacts.systemInstructionsArtifactId,
                    ),
                  }
                : {}),
            },
            normalizedRequest: {
              ...attempt.normalizedRequest,
              artifactId: remap(attempt.normalizedRequest.artifactId),
              sha256: digests.get(remap(attempt.normalizedRequest.artifactId)),
            },
          })),
          prompt: {
            ...interaction.prompt,
            artifactId: remap(interaction.prompt.artifactId),
            definitionSha256: digests.get(remap(interaction.prompt.artifactId)),
          },
          toolContracts: interaction.toolContracts.map((tool) => ({
            ...tool,
            artifactId: remap(tool.artifactId),
            definitionSha256: digests.get(remap(tool.artifactId)),
          })),
        };
      }
      return {
        ...interaction,
        attempts: interaction.attempts.map((attempt) => ({
          ...attempt,
          artifacts: {
            argumentsArtifactId: remap(attempt.artifacts.argumentsArtifactId),
            ...(attempt.artifacts.resultArtifactId
              ? { resultArtifactId: remap(attempt.artifacts.resultArtifactId) }
              : {}),
          },
          normalizedRequest: {
            ...attempt.normalizedRequest,
            artifactId: remap(attempt.normalizedRequest.artifactId),
            sha256: digests.get(remap(attempt.normalizedRequest.artifactId)),
          },
        })),
        tool: {
          ...interaction.tool,
          artifactId: remap(interaction.tool.artifactId),
          definitionSha256: digests.get(remap(interaction.tool.artifactId)),
        },
      };
    });
    return {
      content,
      manifest: InteractionCaptureManifestSchema.parse({
        ...vectorDefinition.interactionCapture,
        artifacts,
        interactions,
      }),
    };
  };

  const afterRestore = buildCapture("after_restore");
  const available = buildCapture("available");
  const revoked = buildCapture("revoked");
  for (const capture of [available, revoked]) {
    for (const [index, binding] of capture.manifest.artifacts.entries()) {
      const content = capture.content.get(binding.contentReference.artifactId);
      if (!content) throw new Error("Recovery capture content is missing before storage");
      const classification = binding.contentReference.classification;
      if (classification === "metadata") {
        throw new Error("Recovery interaction content cannot use metadata classification");
      }
      await store({
        artifactId: binding.contentReference.artifactId,
        classification,
        content,
        keyId: index % 2 === 0 ? artifactKeyId : rotatedArtifactKeyId,
        mediaType: binding.contentReference.mediaType,
      });
    }
  }
  const rotatedArtifactId = available.manifest.artifacts[1]?.contentReference.artifactId;
  if (!rotatedArtifactId) throw new Error("Recovery capture rotated artifact is missing");
  return { afterRestore, available: { ...available, rotatedArtifactId }, revoked };
}

function evidence(
  eventId: string,
  spanId: string,
  options: { readonly sequence?: number; readonly startedAt?: string } = {},
): EvidenceEnvelope {
  return {
    evidence: {
      attributes: { recovery: true },
      contentReferences: [],
      eventId,
      extensions: {},
      kind: "agent.run",
      name: "recovery rehearsal",
      source: {
        sdkName: "@proofstack/recovery-operations",
        sdkVersion: "0.0.0",
        serviceName: "recovery-rehearsal",
      },
      ...(options.sequence === undefined ? {} : { sequence: options.sequence }),
      spanId,
      startedAt: options.startedAt ?? "2026-08-28T03:00:00.000Z",
      status: "ok",
      traceId,
    },
    receivedAt: "2026-08-28T03:00:01.000Z",
    schemaVersion: "0.1",
    scope,
  };
}

function regressionClock(instant: string): { readonly now: () => Date } {
  return { now: () => new Date(instant) };
}

async function seedRecoverableRegressionCatalog(): Promise<void> {
  const evidenceRepository = new PostgresEvidenceRepository(sourcePool);
  await evidenceRepository.append([
    evidence("evt_recovery_snapshot_middle", "80f067aa0ba902b7", {
      sequence: 1,
      startedAt: "2026-08-28T02:59:59.000Z",
    }),
    evidence("evt_recovery_snapshot_started", "81f067aa0ba902b7", {
      startedAt: "2026-08-28T02:59:58.000Z",
    }),
    evidence("evt_recovery_snapshot_first", "82f067aa0ba902b7", {
      sequence: 0,
      startedAt: "2026-08-28T02:59:59.000Z",
    }),
  ]);

  const versionRepository = new PostgresRegressionVersionRepository(sourcePool);
  const principal = regressionPrincipal();
  const publishFixture = (instant: string) =>
    new PublishRegressionFixtureVersion({
      clock: regressionClock(instant),
      evidenceRepository,
      versionRepository,
    });
  const fixtureRoot = await publishFixture("2026-08-28T03:04:00.000Z").execute({
    environmentId: scope.environmentId,
    fixtureId: "fix_recovery_primary",
    principal,
    projectId: scope.projectId,
    request: {
      fixtureVersionId: "fixv_recovery_primary_001",
      name: "Recovery primary fixture",
      source: { kind: "trace_snapshot", traceId },
    },
  });
  const secondFixtureRoot = await publishFixture("2026-08-28T03:05:00.000Z").execute({
    environmentId: scope.environmentId,
    fixtureId: "fix_recovery_secondary",
    principal,
    projectId: scope.projectId,
    request: {
      fixtureVersionId: "fixv_recovery_secondary_001",
      name: "Recovery secondary fixture",
      source: { kind: "trace_snapshot", traceId },
    },
  });

  await evidenceRepository.append([
    evidence("evt_recovery_snapshot_late", "83f067aa0ba902b7", {
      startedAt: "2026-08-28T03:00:00.000Z",
    }),
  ]);
  const fixtureChild = await publishFixture("2026-08-28T03:06:00.000Z").execute({
    environmentId: scope.environmentId,
    fixtureId: fixtureRoot.version.fixtureId,
    principal,
    projectId: scope.projectId,
    request: {
      fixtureVersionId: "fixv_recovery_primary_002",
      name: "Recovery primary fixture after late evidence",
      predecessorVersionId: fixtureRoot.version.fixtureVersionId,
      source: { kind: "trace_snapshot", traceId },
    },
  });

  const datasetRoot = await new PublishRegressionDatasetVersion({
    clock: regressionClock("2026-08-28T03:07:00.000Z"),
    versionRepository,
  }).execute({
    datasetId: "dat_recovery_catalog",
    environmentId: scope.environmentId,
    principal,
    projectId: scope.projectId,
    request: {
      datasetVersionId: "datv_recovery_catalog_001",
      fixtureVersions: [
        {
          fixtureId: secondFixtureRoot.version.fixtureId,
          fixtureVersionId: secondFixtureRoot.version.fixtureVersionId,
        },
        {
          fixtureId: fixtureChild.version.fixtureId,
          fixtureVersionId: fixtureChild.version.fixtureVersionId,
        },
      ],
      name: "Recovery regression catalog",
    },
  });
  const datasetChild = await new PublishRegressionDatasetVersion({
    clock: regressionClock("2026-08-28T03:08:00.000Z"),
    versionRepository,
  }).execute({
    datasetId: datasetRoot.version.datasetId,
    environmentId: scope.environmentId,
    principal,
    projectId: scope.projectId,
    request: {
      datasetVersionId: "datv_recovery_catalog_002",
      fixtureVersions: [
        {
          fixtureId: fixtureChild.version.fixtureId,
          fixtureVersionId: fixtureChild.version.fixtureVersionId,
        },
        {
          fixtureId: secondFixtureRoot.version.fixtureId,
          fixtureVersionId: secondFixtureRoot.version.fixtureVersionId,
        },
      ],
      name: "Recovery regression catalog reordered",
      predecessorVersionId: datasetRoot.version.datasetVersionId,
    },
  });

  regressionCatalogState = {
    datasetChild: datasetChild.version,
    datasetRoot: datasetRoot.version,
    fixtureChild: fixtureChild.version,
    fixtureRoot: fixtureRoot.version,
    secondFixtureRoot: secondFixtureRoot.version,
  };
}

async function seedRecoverableRecordedFixtures(
  captures: Awaited<ReturnType<typeof seedRecoverableArtifacts>>,
): Promise<void> {
  const catalog = requiredRegressionCatalogState();
  const versionRepository = new PostgresRegressionVersionRepository(sourcePool);
  const principal = regressionPrincipal();
  const publishAt = (instant: string) =>
    new PublishRecordedInteractionFixtureVersion({
      clock: regressionClock(instant),
      versionRepository,
    });
  const available = await publishAt("2026-08-28T03:09:00.000Z").execute({
    environmentId: scope.environmentId,
    fixtureId: catalog.secondFixtureRoot.fixtureId,
    principal,
    projectId: scope.projectId,
    request: {
      fixtureVersionId: "fixv_recovery_secondary_recorded",
      interactionCapture: captures.available.manifest,
      name: "Recovery available interaction fixture",
      predecessorVersionId: catalog.secondFixtureRoot.fixtureVersionId,
    },
  });
  const revoked = await publishAt("2026-08-28T03:10:00.000Z").execute({
    environmentId: scope.environmentId,
    fixtureId: catalog.fixtureChild.fixtureId,
    principal,
    projectId: scope.projectId,
    request: {
      fixtureVersionId: "fixv_recovery_primary_recorded",
      interactionCapture: captures.revoked.manifest,
      name: "Recovery revoked interaction fixture",
      predecessorVersionId: catalog.fixtureChild.fixtureVersionId,
    },
  });
  const revocation = await new RevokeRecordedInteractionFixtureContent({
    clock: regressionClock("2026-08-28T03:11:00.000Z"),
    identities: new SecureInteractionFixtureRevocationIdentityGenerator(),
    versionRepository,
  }).execute({
    environmentId: scope.environmentId,
    fixtureId: revoked.version.fixtureId,
    fixtureVersionId: revoked.version.fixtureVersionId,
    principal,
    projectId: scope.projectId,
    request: { reason: "Recovery rehearsal recorded content revocation" },
  });
  expect(revocation.contentAvailability).toBe("revoked");

  const artifactRepository = new PostgresArtifactCatalogRepository(sourcePool);
  const purge = new PurgeArtifact({
    catalog: artifactRepository,
    clock: { now: () => new Date("2026-08-28T03:12:00.000Z") },
    identities: new SecureArtifactIdentityGenerator(),
    objects: sourceObjects,
  });
  for (const [index, binding] of captures.revoked.manifest.artifacts.entries()) {
    if (index % 2 === 0) {
      await purge.execute({
        artifactId: binding.contentReference.artifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      });
    }
  }

  recordedRecoveryState = {
    afterRestoreContent: captures.afterRestore.content,
    afterRestoreManifest: captures.afterRestore.manifest,
    availableContent: captures.available.content,
    availableVersion: available.version,
    revokedVersion: revoked.version,
  };
}

async function withRecoveryTenantTransactionOn<Result>(
  database: Pool,
  work: (client: PoolClient) => Promise<Result>,
): Promise<Result> {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('proofstack.tenant_id', $1, true)", [scope.tenantId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function withRecoveryTenantTransaction<Result>(
  work: (client: PoolClient) => Promise<Result>,
): Promise<Result> {
  return withRecoveryTenantTransactionOn(sourcePool, work);
}

async function seedRecoverableReplayState(): Promise<void> {
  const dataset = requiredRegressionCatalogState().datasetRoot;
  const workerProtocol = { name: "proofstack.replay-worker", version: "1.0.0" } as const;
  const targetAdapter = {
    name: "proofstack.recovery_target",
    protocolVersion: "1.0.0",
    version: "1.0.0",
  } as const;
  const targetDefinition = {
    build: {
      builderId: "proofstack.recovery_builder",
      dependencySnapshotSha256: "1".repeat(64),
      executableSha256: "2".repeat(64),
      invocationSha256: "3".repeat(64),
      provenance: {
        artifactId: availableArtifactId,
        classification: "internal",
        mediaType: "application/json",
        sha256: sha256(availableArtifactContent),
        sizeBytes: availableArtifactContent.byteLength,
      },
    },
    environmentVariableNames: [],
    execution: {
      implementationId: "impl_recovery_target",
      implementationSha256: "4".repeat(64),
      kind: "preinstalled",
    },
    mounts: [],
    outputLimits: {
      emittedArtifactBytes: 1_048_576,
      stderrBytes: 65_536,
      stdoutBytes: 65_536,
    },
    runtime: {
      architecture: "x64",
      entryPoint: "dist/recovery-target.js",
      family: "node",
      platform: "linux",
      version: "24.13.1",
    },
    schemaVersion: "0.1",
    scope,
    source: {
      repositoryUrl: "https://github.com/Kwondh0321/proofstack",
      revision: proofstackRevision(),
    },
    subprocessPolicy: { mode: "denied" },
    supportedBoundaryKinds: ["model"],
    supportedBoundaryModes: ["live_provider"],
    targetAdapter,
    targetId: "target_recovery",
    targetReleaseId: "trg_recovery_001",
    workerProtocol,
  } as const satisfies TargetReleaseDefinition;
  const targetRelease = TargetReleaseSchema.parse({
    ...targetDefinition,
    createdAt: "2026-08-28T03:10:00.000Z",
    createdByPrincipalId: "usr_recovery",
    definitionSha256: "b".repeat(64),
  });
  const boundary = {
    boundaryId: "bnd_recovery_model",
    credential: {
      credentialId: "cred_recovery_model",
      credentialVersionId: "crv_recovery_model_001",
    },
    destination: {
      hostname: "api.recovery.example",
      port: 443,
      scheme: "https",
    },
    endpointProfile: {
      definitionSha256: "5".repeat(64),
      endpointProfileId: "end_recovery_model",
      endpointProfileVersion: "1.0.0",
    },
    kind: "model",
    mode: "live_provider",
    operation: "generate",
    requestLimits: { requestBytes: 4_096, responseBytes: 65_536 },
    sideEffect: { kind: "read_only" },
    usageSource: "provider_reported",
  } as const;
  const planDefinition = {
    boundaries: [boundary],
    budget: {
      concurrentInteractions: { limit: 1, measurement: "measured" },
      elapsedMilliseconds: { limit: 1_200_000, measurement: "measured" },
      emittedArtifactBytes: { limit: 1_048_576, measurement: "measured" },
      inputTokens: { limit: 4_096, measurement: "provider_reported" },
      jobAttempts: { limit: 2, measurement: "measured" },
      modelRequests: { limit: 4, measurement: "measured" },
      outputTokens: { limit: 4_096, measurement: "provider_reported" },
      providerCostMicrounits: { limit: 1_000_000, measurement: "unavailable" },
      retrievedBytes: { limit: 1_048_576, measurement: "measured" },
      toolCalls: { limit: 4, measurement: "measured" },
    },
    dataset: {
      datasetId: dataset.datasetId,
      datasetVersionId: dataset.datasetVersionId,
      definitionSha256: dataset.definitionSha256,
    },
    isolationProfile: {
      definitionSha256: "6".repeat(64),
      id: "iso_recovery_local",
      kind: "local_child_process",
      version: "1.0.0",
    },
    planId: "plan_recovery",
    planVersionId: "plv_recovery_001",
    retryPolicy: {
      automatic: true,
      backoff: { kind: "none" },
      idempotencyRequirement: "read_only",
      maxAttempts: 2,
      perAttemptTimeoutMilliseconds: 600_000,
      retryableErrors: ["target_process_interrupted"],
      totalDeadlineMilliseconds: 1_200_000,
    },
    runtimeProfile: {
      definitionSha256: "7".repeat(64),
      family: "node",
      id: "run_recovery_node",
      version: "1.0.0",
    },
    schemaVersion: "0.1",
    scope,
    targetRelease: {
      definitionSha256: targetRelease.definitionSha256,
      targetAdapter,
      targetId: targetRelease.targetId,
      targetReleaseId: targetRelease.targetReleaseId,
      workerProtocol,
    },
    workerProtocol,
  } as const satisfies ReplayPlanDefinition;
  const replayPlan = ReplayPlanSchema.parse({
    ...planDefinition,
    createdAt: "2026-08-28T03:11:00.000Z",
    createdByPrincipalId: "usr_recovery",
    definitionSha256: "c".repeat(64),
  });

  await withRecoveryTenantTransaction(async (client) => {
    await client.query(
      `INSERT INTO public.proofstack_replay_targets (
        tenant_id, project_id, environment_id, target_id
      ) VALUES ($1, $2, $3, $4)`,
      [scope.tenantId, scope.projectId, scope.environmentId, targetRelease.targetId],
    );
    await client.query(
      `INSERT INTO public.proofstack_target_releases (
        tenant_id, project_id, environment_id, target_id, target_release_id,
        schema_version, definition_sha256, target_adapter_name, target_adapter_version,
        target_adapter_protocol_version, worker_protocol_name, worker_protocol_version,
        execution_kind, provenance_artifact_id, execution_artifact_id,
        emitted_artifact_bytes, stderr_bytes, stdout_bytes, created_at, created_at_lexical,
        created_by_principal_id, release
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NULL,
        $15, $16, $17, $18::timestamptz, $19, $20, $21::jsonb
      )`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        targetRelease.targetId,
        targetRelease.targetReleaseId,
        targetRelease.schemaVersion,
        targetRelease.definitionSha256,
        targetRelease.targetAdapter.name,
        targetRelease.targetAdapter.version,
        targetRelease.targetAdapter.protocolVersion,
        targetRelease.workerProtocol.name,
        targetRelease.workerProtocol.version,
        targetRelease.execution.kind,
        targetRelease.build.provenance.artifactId,
        targetRelease.outputLimits.emittedArtifactBytes,
        targetRelease.outputLimits.stderrBytes,
        targetRelease.outputLimits.stdoutBytes,
        targetRelease.createdAt,
        targetRelease.createdAt,
        targetRelease.createdByPrincipalId,
        JSON.stringify(targetRelease),
      ],
    );
    await client.query(
      `INSERT INTO public.proofstack_replay_plan_resources (
        tenant_id, project_id, environment_id, plan_id
      ) VALUES ($1, $2, $3, $4)`,
      [scope.tenantId, scope.projectId, scope.environmentId, replayPlan.planId],
    );
    await client.query(
      `INSERT INTO public.proofstack_replay_plans (
        tenant_id, project_id, environment_id, plan_id, plan_version_id, schema_version,
        definition_sha256, target_id, target_release_id, target_definition_sha256,
        target_adapter_name, target_adapter_version, target_adapter_protocol_version,
        worker_protocol_name, worker_protocol_version, dataset_id, dataset_version_id,
        dataset_definition_sha256, runtime_profile_id, runtime_profile_version,
        runtime_profile_definition_sha256, isolation_profile_id, isolation_profile_version,
        isolation_profile_definition_sha256, boundary_count, retry_automatic,
        retry_max_attempts, retry_per_attempt_timeout_milliseconds,
        retry_total_deadline_milliseconds, created_at, created_at_lexical,
        created_by_principal_id, plan
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29,
        $30::timestamptz, $31, $32, $33::jsonb
      )`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        replayPlan.planId,
        replayPlan.planVersionId,
        replayPlan.schemaVersion,
        replayPlan.definitionSha256,
        replayPlan.targetRelease.targetId,
        replayPlan.targetRelease.targetReleaseId,
        replayPlan.targetRelease.definitionSha256,
        replayPlan.targetRelease.targetAdapter.name,
        replayPlan.targetRelease.targetAdapter.version,
        replayPlan.targetRelease.targetAdapter.protocolVersion,
        replayPlan.workerProtocol.name,
        replayPlan.workerProtocol.version,
        replayPlan.dataset.datasetId,
        replayPlan.dataset.datasetVersionId,
        replayPlan.dataset.definitionSha256,
        replayPlan.runtimeProfile.id,
        replayPlan.runtimeProfile.version,
        replayPlan.runtimeProfile.definitionSha256,
        replayPlan.isolationProfile.id,
        replayPlan.isolationProfile.version,
        replayPlan.isolationProfile.definitionSha256,
        replayPlan.boundaries.length,
        replayPlan.retryPolicy.automatic,
        replayPlan.retryPolicy.maxAttempts,
        replayPlan.retryPolicy.perAttemptTimeoutMilliseconds,
        replayPlan.retryPolicy.totalDeadlineMilliseconds,
        replayPlan.createdAt,
        replayPlan.createdAt,
        replayPlan.createdByPrincipalId,
        JSON.stringify(replayPlan),
      ],
    );
    await client.query(
      `INSERT INTO public.proofstack_replay_plan_budgets (
        tenant_id, project_id, environment_id, plan_id, plan_version_id,
        dimension, limit_value, measurement
      )
      SELECT $1, $2, $3, $4, $5, budget.key,
        (budget.value ->> 'limit')::bigint,
        budget.value ->> 'measurement'
      FROM jsonb_each($6::jsonb) AS budget(key, value)`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        replayPlan.planId,
        replayPlan.planVersionId,
        JSON.stringify(replayPlan.budget),
      ],
    );
    await client.query(
      `INSERT INTO public.proofstack_replay_plan_boundaries (
        tenant_id, project_id, environment_id, plan_id, plan_version_id,
        boundary_position, boundary_id, boundary_kind, boundary_mode,
        recorded_fixture_id, recorded_fixture_version_id, recorded_fixture_definition_sha256,
        recorded_invocation_definition_sha256, simulator_target_id,
        simulator_target_release_id, simulator_definition_sha256,
        simulator_target_adapter_name, simulator_target_adapter_version,
        simulator_target_adapter_protocol_version, simulator_worker_protocol_name,
        simulator_worker_protocol_version, qualification_artifact_id, credential_id,
        credential_version_id, endpoint_profile_id, endpoint_profile_version,
        endpoint_profile_definition_sha256, destination_hostname, destination_port,
        destination_scheme, operation, request_bytes, response_bytes, side_effect_kind,
        risk_acceptance_artifact_id, declaration
      ) VALUES (
        $1, $2, $3, $4, $5, 0, $6, $7, $8,
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
        $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, NULL, $21::jsonb
      )`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        replayPlan.planId,
        replayPlan.planVersionId,
        boundary.boundaryId,
        boundary.kind,
        boundary.mode,
        boundary.credential.credentialId,
        boundary.credential.credentialVersionId,
        boundary.endpointProfile.endpointProfileId,
        boundary.endpointProfile.endpointProfileVersion,
        boundary.endpointProfile.definitionSha256,
        boundary.destination.hostname,
        boundary.destination.port,
        boundary.destination.scheme,
        boundary.operation,
        boundary.requestLimits.requestBytes,
        boundary.requestLimits.responseBytes,
        boundary.sideEffect.kind,
        JSON.stringify(boundary),
      ],
    );
    const jobId = "job_recovery_001";
    await client.query(
      "SELECT * FROM public.proofstack_create_replay_job($1, $2, $3, $4, $5, $6, $7)",
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        replayPlan.planId,
        replayPlan.planVersionId,
        replayPlan.definitionSha256,
        "usr_recovery",
      ],
    );
    const claim = await client.query<{ readonly worker_fence: unknown }>(
      `SELECT * FROM public.proofstack_claim_replay_job(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        "att_recovery_001",
        "lease_recovery_001",
        "worker_recovery_001",
        workerProtocol.name,
        workerProtocol.version,
        "8".repeat(64),
        30_000,
      ],
    );
    const fence = ReplayWorkerMutationFenceSchema.parse(claim.rows[0]?.worker_fence);
    const requested = {
      concurrentInteractions: 0,
      elapsedMilliseconds: 0,
      emittedArtifactBytes: 0,
      inputTokens: 12,
      jobAttempts: 1,
      modelRequests: 1,
      outputTokens: 0,
      providerCostMicrounits: 0,
      retrievedBytes: 0,
      toolCalls: 0,
    };
    await client.query(
      `SELECT * FROM public.proofstack_reserve_replay_budget(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        "res_recovery_001",
        JSON.stringify({ kind: "attempt_start" }),
        JSON.stringify(requested),
      ],
    );
    const measured = (amount: number) => ({ amount, source: "measured", status: "observed" });
    const usage = {
      concurrentInteractions: measured(0),
      elapsedMilliseconds: measured(0),
      emittedArtifactBytes: measured(0),
      inputTokens: { amount: 12, source: "provider_reported", status: "observed" },
      jobAttempts: measured(1),
      modelRequests: measured(1),
      outputTokens: { amount: 0, source: "provider_reported", status: "observed" },
      providerCostMicrounits: { reason: "source_unavailable", status: "unavailable" },
      retrievedBytes: measured(0),
      toolCalls: measured(0),
    };
    await client.query(
      `SELECT * FROM public.proofstack_reconcile_replay_budget(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        "rec_recovery_001",
        "res_recovery_001",
        JSON.stringify(usage),
      ],
    );
    await client.query(
      `SELECT * FROM public.proofstack_append_replay_execution_observation(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        "obs_recovery_execution_001",
        JSON.stringify({
          control: "process_boundary",
          evidenceSha256: "9".repeat(64),
          kind: "isolation",
          verdict: "verified",
        }),
      ],
    );
    const observationClock = await client.query<{ readonly observed_at: string }>(`
      SELECT to_char(
        transaction_timestamp() AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ) AS observed_at
    `);
    const observedAt = observationClock.rows[0]?.observed_at;
    if (!observedAt) throw new Error("Recovery replay observation clock is unavailable");
    const usageObservation = {
      boundaryId: boundary.boundaryId,
      measurements: [
        {
          dimension: "inputTokens",
          usage: { amount: 12, source: "provider_reported", status: "observed" },
        },
      ],
      mutationFence: fence,
      observationId: "obs_recovery_usage_001",
      observationSequence: 1,
      observedAt,
      schemaVersion: "0.1",
      scope,
      sourceEventSha256: "a".repeat(64),
    };
    await client.query(
      `INSERT INTO public.proofstack_replay_observations (
        tenant_id, project_id, environment_id, job_id, observation_id,
        observation_sequence, schema_version, observation_kind, payload_kind,
        boundary_id, source_event_sha256, attempt_id, lease_id, worker_id,
        fencing_token, recovery_epoch, observed_at, observed_at_lexical, observation
      ) VALUES (
        $1, $2, $3, $4, $5, 1, '0.1', 'usage', NULL, $6, $7,
        $8, $9, $10, $11, $12, $13::timestamptz, $14, $15::jsonb
      )`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        jobId,
        usageObservation.observationId,
        boundary.boundaryId,
        usageObservation.sourceEventSha256,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        observedAt,
        observedAt,
        JSON.stringify(usageObservation),
      ],
    );
    await client.query(
      `INSERT INTO public.proofstack_replay_usage_measurements (
        tenant_id, observation_id, observation_kind, dimension,
        usage_status, amount, source, unavailable_reason
      ) VALUES ($1, $2, 'usage', 'inputTokens', 'observed', 12, 'provider_reported', NULL)`,
      [scope.tenantId, usageObservation.observationId],
    );
    await client.query(
      `SELECT * FROM public.proofstack_request_replay_cancellation(
        $1, $2, $3, $4, 'operator_request', $5, $6
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        "can_recovery_001",
        "Stop the representative replay after its recoverable evidence is durable.",
        "usr_recovery",
      ],
    );
    await client.query(
      `SELECT * FROM public.proofstack_acknowledge_replay_cancellation(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, 'stopped_before_target_start'
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        "ack_recovery_001",
      ],
    );
    await client.query(
      `SELECT * FROM public.proofstack_complete_replay_job(
        $1, $2, $3, $4, $5, $6, $7, $8,
        'cancelled', 'cancellation_committed', $9::jsonb, NULL
      )`,
      [
        scope.projectId,
        scope.environmentId,
        jobId,
        fence.attemptId,
        fence.leaseId,
        fence.workerId,
        fence.fencingToken,
        fence.recoveryEpoch,
        JSON.stringify({
          code: "cancelled",
          effectCertainty: "none",
          message: "Recovery rehearsal stopped the bounded replay.",
        }),
      ],
    );

    const runningJobId = "job_recovery_active";
    const queuedJobId = "job_recovery_queued";
    await client.query(
      "SELECT * FROM public.proofstack_create_replay_job($1, $2, $3, $4, $5, $6, $7)",
      [
        scope.projectId,
        scope.environmentId,
        runningJobId,
        replayPlan.planId,
        replayPlan.planVersionId,
        replayPlan.definitionSha256,
        "usr_recovery",
      ],
    );
    const activeClaim = await client.query<{
      readonly job: unknown;
      readonly worker_fence: unknown;
    }>(
      `SELECT * FROM public.proofstack_claim_replay_job(
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
      )`,
      [
        scope.projectId,
        scope.environmentId,
        runningJobId,
        "att_recovery_active_source",
        "lease_recovery_active_source",
        "worker_recovery_source",
        workerProtocol.name,
        workerProtocol.version,
        "d".repeat(64),
        600_000,
      ],
    );
    await client.query(
      "SELECT * FROM public.proofstack_create_replay_job($1, $2, $3, $4, $5, $6, $7)",
      [
        scope.projectId,
        scope.environmentId,
        queuedJobId,
        replayPlan.planId,
        replayPlan.planVersionId,
        replayPlan.definitionSha256,
        "usr_recovery",
      ],
    );
    replayRecoveryState = {
      queuedJobId,
      runningJobId,
      sourceFence: ReplayWorkerMutationFenceSchema.parse(activeClaim.rows[0]?.worker_fence),
      sourceJob: ReplayJobSchema.parse(activeClaim.rows[0]?.job),
    };
  });
}

async function seedRecoverableEvaluationGraph(): Promise<void> {
  const harness = await createModelAssuranceRepositoryTestHarness("recovery");
  const evaluationRepository = new PostgresEvaluationRepository(sourcePool);
  for (const fixture of harness.evaluation.records) {
    await publishEvaluationFixture(evaluationRepository, fixture);
  }
  const modelAssuranceRepository = new PostgresModelAssuranceRepository(sourcePool);
  for (const fixture of harness.records) {
    await modelAssuranceRepository.publish(fixture.kind, fixture.record as never);
  }
  const assessment = await new CreateModelAssuranceAssessment({
    clock: new FixedClock(new Date("2026-09-02T06:00:00.000Z")),
    evaluationRepository,
    modelAssuranceRepository,
  }).execute(harness.command);
  expect(assessment.record).toMatchObject({ eligibility: "eligible", reasons: [] });
}

async function seedRecoverableComparisonGraph(): Promise<void> {
  const harness = createComparisonRepositoryTestHarness("recovery");
  const repository = new PostgresComparisonRepository(sourcePool);
  for (const fixture of harness.records) {
    await publishComparisonFixture(repository, fixture);
  }
}

async function seedRecoverableReleaseCandidateGraph(): Promise<void> {
  const candidate = releaseCandidateFixture("recovery_candidate", scope);
  const successor = releaseCandidateFixture("recovery_candidate", scope, {
    predecessor: {
      candidateId: candidate.candidateId,
      candidateVersionId: candidate.candidateVersionId,
      definitionSha256: candidate.definitionSha256,
    },
    version: "v2",
  });
  const repository = new PostgresReleaseCandidateRepository(sourcePool);
  await expect(repository.publishReleaseCandidate(candidate)).resolves.toMatchObject({
    created: true,
  });
  await expect(repository.publishReleaseCandidate(successor)).resolves.toMatchObject({
    created: true,
  });
  await expect(repository.publishReleaseCandidate(structuredClone(successor))).resolves.toEqual({
    candidate: successor,
    created: false,
  });
  releaseCandidateRecoveryState = { candidate, successor };
}

async function publishReleasePolicyRecord(policy: ReleasePolicy): Promise<void> {
  const client = await sourcePool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('proofstack.tenant_id', $1, true)", [
      policy.scope.tenantId,
    ]);
    await client.query("SELECT set_config('proofstack.project_id', $1, true)", [
      policy.scope.projectId,
    ]);
    await client.query("SELECT set_config('proofstack.environment_id', $1, true)", [
      policy.scope.environmentId,
    ]);
    await client.query("SELECT public.proofstack_publish_release_policy($1::jsonb)", [
      {
        definitionSha256: policy.definitionSha256,
        environmentId: policy.scope.environmentId,
        policyId: policy.policyId,
        policyVersionId: policy.policyVersionId,
        projectId: policy.scope.projectId,
        publishedAt: policy.publishedAt,
        publishedByPrincipalId: policy.publishedByPrincipalId,
        record: policy,
        schemaVersion: policy.schemaVersion,
        tenantId: policy.scope.tenantId,
      },
    ]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function publishReleasePolicyLifecycleRecord(
  event: ReleasePolicyLifecycleEvent,
): Promise<void> {
  const client = await sourcePool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('proofstack.tenant_id', $1, true)", [
      event.scope.tenantId,
    ]);
    await client.query("SELECT set_config('proofstack.project_id', $1, true)", [
      event.scope.projectId,
    ]);
    await client.query("SELECT set_config('proofstack.environment_id', $1, true)", [
      event.scope.environmentId,
    ]);
    await client.query("SELECT public.proofstack_publish_release_policy_lifecycle($1::jsonb)", [
      {
        actorPrincipalId: event.actorPrincipalId,
        environmentId: event.scope.environmentId,
        eventId: event.eventId,
        occurredAt: event.occurredAt,
        projectId: event.scope.projectId,
        record: event,
        schemaVersion: event.schemaVersion,
        tenantId: event.scope.tenantId,
      },
    ]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function seedRecoverableReleasePolicyGraph(): Promise<void> {
  const { policy, successor, supersession } =
    createReleasePolicyRepositoryTestHarness("recovery_policy");
  await publishReleasePolicyRecord(policy);
  await publishReleasePolicyRecord(successor);
  await publishReleasePolicyLifecycleRecord(supersession);
  releasePolicyRecoveryState = { policy, successor, supersession };
  const selections = new PostgresReleasePolicySelectionRepository(sourcePool);
  await selections.publishReleasePolicySelection(selectionRecovery.original);
  await selections.publishReleasePolicySelection(selectionRecovery.successor);
  await selections.publishReleasePolicySelectionLifecycleEvent(selectionRecovery.event);
  const reviewers = new PostgresReleaseReviewerAuthorityRepository(sourcePool);
  await reviewers.publishReleaseReviewerAuthority(reviewerRecovery.original);
  await reviewers.publishReleaseReviewerAuthority(reviewerRecovery.successor);
  await reviewers.publishReleaseReviewerAuthorityLifecycleEvent(reviewerRecovery.event);
  const approvals = new PostgresReleaseApprovalRepository(sourcePool);
  await approvals.publishReleaseApproval(approvalRecovery.original);
  await approvals.publishReleaseApproval(approvalRecovery.successor);
  await approvals.publishReleaseApproval(approvalRecovery.exception);
  await approvals.publishReleaseApprovalRevocation(approvalRecovery.revocation);
  const inputs = new PostgresReleaseDecisionInputRepository(sourcePool);
  expect(await inputs.publishReleaseDecisionInput(decisionInputRecovery)).toEqual({
    created: true,
    graph: decisionInputRecovery,
  });
  await withExactScopeTransaction(sourcePool, scope, async (client) => {
    const { record, canonical } = decisionHistoryRecovery;
    await client.query(
      `INSERT INTO public.proofstack_release_decisions
         (tenant_id, project_id, environment_id, decision_id, definition_sha256,
          input_id, input_sha256, canonical_utf8, record)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        scope.tenantId,
        scope.projectId,
        scope.environmentId,
        record.decisionId,
        record.definitionSha256,
        record.input.decisionInputRequestId,
        record.input.definitionSha256,
        canonical,
        record,
      ],
    );
  });
  decisionInputReservationReceipts = await readDecisionInputReservationReceipts(sourcePool);
  expect(decisionInputReservationReceipts).toHaveLength(
    decisionInputRecovery.request.evaluations.length,
  );
  expect(
    (decisionInputReservationReceipts as Record<string, unknown>[]).every(
      (r) =>
        r["reservation_profile"] === 1 &&
        typeof r["reserved_at_lexical"] === "string" &&
        typeof r["reserved_at_key"] === "string",
    ),
  ).toBe(true);
  for (const [index, token] of serviceRecoveryTokens.entries()) {
    const credentialId = serviceRecoveryIds[index];
    if (!credentialId) throw new Error("Missing service recovery fixture ID");
    const body = {
      credentialId,
      principalId: "principal_recovery_service_publisher",
      prefix: token.prefix,
      passwordHash: await hashServiceTokenSecret(token.secret),
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      resourceScope: {
        mode: "restricted",
        projects: [{ projectId: scope.projectId, environmentIds: [scope.environmentId] }],
      },
    };
    await withExactScopeTransaction(sourcePool, scope, async (client) => {
      expect(
        (
          await client.query(
            "SELECT public.proofstack_create_release_service_credential($1::jsonb,$2::jsonb) AS created",
            [JSON.stringify(scope), JSON.stringify(body)],
          )
        ).rows,
      ).toEqual([{ created: true }]);
      if (index === 1)
        expect(
          (
            await client.query(
              "SELECT public.proofstack_revoke_release_service_credential($1::jsonb,$2,'administrative') AS created",
              [JSON.stringify(scope), credentialId],
            )
          ).rows,
        ).toEqual([{ created: true }]);
      const retained = await readPostgresReleaseServiceCredentialOnClient(
        client,
        scope,
        credentialId,
        new ReleaseDecisionVerificationBudget({
          maxAcquisitionRecords: 1000,
          maxAcquisitionRecordBytes: 1024 * 1024,
          maxApprovalRecords: 0,
        }),
      );
      expect(retained).not.toBeNull();
      expect(retained?.grant.state).toBe(index === 0 ? "active" : "inactive");
      serviceRecoveryStates.push(retained);
    });
  }
  const activeToken = serviceRecoveryTokens[0];
  if (!activeToken) throw new Error("Missing active service recovery fixture");
  expect(
    await new ServiceTokenAuthenticator(
      new PostgresReleaseServiceCredentialRepository(sourcePool),
    ).authenticate(activeToken.value, "service_recovery_before_backup"),
  ).toMatchObject({
    principalType: "service",
    principalId: "principal_recovery_service_publisher",
    capabilities: ["release:decision:publish"],
  });
}

async function seedRecoverableWorkflow1Graph(): Promise<void> {
  const roles = workflowRuntimeRoleOptions("source");
  await provisionRuntimeRoles(sourcePool, roles);
  const outputRoot = await mkdtemp(join(tmpdir(), "proofstack-recovery-workflow-1-"));
  temporaryDirectories.push(outputRoot);
  const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: fileURLToPath(new URL("../../..", import.meta.url)),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  const assessmentValidUntil = new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();
  const controlPrincipal = workflowControlPrincipal();
  let runtime = await createWorkflowRuntime(
    databaseUrl,
    roles,
    recoveryBuckets.source,
    "source-before-restart",
  );
  let prepared: PreparedWorkflow1Acceptance;
  try {
    prepared = await prepareWorkflow1Acceptance({
      assessmentValidUntil,
      comparisonClient: runtime.comparisonClient,
      controlPrincipal,
      durableReplay: {
        apiUrl: runtime.apiUrl,
        environmentId: workflowScope.environmentId,
        outputRoot,
        projectId: workflowScope.projectId,
        sourceRevision,
        tenantId: workflowScope.tenantId,
        workerDatabaseUrl: databaseUrlForRole(databaseUrl, roles.replayWorker),
        workerEntryPointPath: fileURLToPath(
          import.meta.resolve("@proofstack/example-durable-replay/worker"),
        ),
      },
      evaluationClient: runtime.evaluationClient,
      evaluationWorker: runtime.evaluationWorker,
      modelClient: runtime.modelClient,
      modelWorker: runtime.modelWorker,
      namespace: workflowNamespace,
      selectApiPrincipal: runtime.selectApiPrincipal,
    });
  } finally {
    await runtime.close();
  }

  runtime = await createWorkflowRuntime(
    databaseUrl,
    roles,
    recoveryBuckets.source,
    "source-after-restart",
  );
  try {
    await Promise.all([
      runtime.evaluationWorker.checkReadiness(),
      runtime.modelWorker.checkReadiness(),
    ]);
    const summary = await completeWorkflow1Acceptance(runtime.comparisonClient, prepared);
    await verifyWorkflowReadBack(summary, runtime);
    workflowRecoverySummary = summary;
  } finally {
    await runtime.close();
  }
  await exerciseAuthenticatedInstallerRecovery(
    sourcePool,
    databaseUrl,
    roles.releaseAuthority,
    false,
  );
  await exerciseAuthenticatedReviewerRecovery(
    sourcePool,
    databaseUrl,
    roles.reviewerAuthority,
    false,
  );
}

async function seedAuthoritativeState(): Promise<void> {
  await migrateDatabase(sourcePool);

  const artifactRepository = new PostgresArtifactCatalogRepository(sourcePool);
  const interactionCaptures = await seedRecoverableArtifacts(artifactRepository);

  await seedRecoverableRegressionCatalog();
  await seedRecoverableRecordedFixtures(interactionCaptures);
  await seedRecoverableReplayState();
  await seedRecoverableEvaluationGraph();
  await seedRecoverableComparisonGraph();
  await seedRecoverableReleaseCandidateGraph();
  await seedRecoverableReleasePolicyGraph();
  await seedRecoverableWorkflow1Graph();
  await new PostgresProjectionCursorRepository(sourcePool).advance(scope.tenantId, {
    consumerName: "trace.projector",
    generation: 1,
    lastOutboxId: "1",
  });
  const receiptToken = "70000000-0000-4000-8000-000000000001";
  const receipts = new PostgresConsumerReceiptRepository(sourcePool, () => receiptToken);
  await receipts.claim(scope.tenantId, {
    consumerName: "trace.projector",
    leaseDurationMs: 60_000,
    messageId: "message_recovery",
    payloadSha256: "c".repeat(64),
    workerId: "wrk_recovery",
  });
  await receipts.complete(scope.tenantId, {
    consumerName: "trace.projector",
    leaseToken: receiptToken,
    messageId: "message_recovery",
  });

  await bootstrapApiKey(sourcePool, {
    actorPrincipalId: "usr_recovery",
    capabilities: ["evidence:ingest", "evidence:read"],
    name: "recovery workload",
    resourceScope: { mode: "tenant" },
    tenantId: scope.tenantId,
  });
  await createOidcBinding(sourcePool, {
    actorPrincipalId: "usr_recovery",
    bindingId: "oid_recovery_binding",
    capabilities: ["evidence:read"],
    issuer: "https://identity.recovery.example",
    principalId: "usr_recovery_viewer",
    resourceScope: { mode: "tenant" },
    roles: ["viewer"],
    subject: "recovery-subject",
    tenantId: scope.tenantId,
  });
  const oidc = new PostgresOidcIdentityRepository(sourcePool);
  await oidc.create({
    lifetimeSeconds: 600,
    protectedPayload: `otx_v1_${"A".repeat(16)}_${"B".repeat(32)}_${"C".repeat(22)}`,
    stateDigest: "d".repeat(64),
  });
  await oidc.create({
    absoluteLifetimeSeconds: 3_600,
    bindingId: "oid_recovery_binding",
    csrfDigest: "e".repeat(64),
    idleLifetimeSeconds: 900,
    sessionDigest: "f".repeat(64),
    sessionId: "ses_recovery_browser",
  });
}

interface TableNamesRow {
  readonly table_name: string;
}

interface JsonRowsRow {
  readonly rows: unknown[] | null;
}

interface SequenceSnapshotRow {
  readonly last_value: string | null;
  readonly sequencename: string;
}

let policyJobRecoveryFixtures: readonly PolicyEvaluationJobSnapshot[] = [];
const policySnapshotRecoveryFixtures = new Map<
  string,
  { snapshot: PolicyEvaluationSnapshot; pageSet: PolicyEvaluationSnapshotPageSet }
>();
let policyResultRecoveryFixture:
  | { pageSet: PolicyEvaluationSnapshotPageSet; evaluation: PolicyEvaluation }
  | undefined;

async function seedPolicyJobRecoveryFixtures(): Promise<void> {
  const control = new PostgresPolicyEvaluationJobControlRepository(sourcePool);
  const worker = new PostgresPolicyEvaluationJobWorkerRepository(sourcePool);
  const graphs: PolicyEvaluationJobSnapshot[] = [];
  for (const kind of [
    "queued",
    "active",
    "acquisition",
    "retry",
    "cancelled",
    "failed",
    "timed_out",
    "budget_exhausted",
  ] as const) {
    const request = policyJobConformanceRequest(scope);
    request.evaluationRequestId = `policy_recovery_request_${kind}`;
    request.limits.leaseDurationMilliseconds = 60000;
    if (kind === "failed") {
      request.limits.maxAttempts = 1;
      request.limits.maxRuleEvaluations = MAX_POLICY_RULES;
      request.limits.retryableErrors = [];
      request.limits.retryBackoffMilliseconds = 0;
    }
    if (kind === "timed_out") {
      request.limits.heartbeatIntervalMilliseconds = 100;
      request.limits.leaseDurationMilliseconds = 1000;
      request.limits.perAttemptTimeoutMilliseconds = 2000;
      request.limits.totalDeadlineMilliseconds = 2000;
      request.limits.retryBackoffMilliseconds = 0;
    }
    const {
      createdAt: _at,
      createdByPrincipalId: _by,
      definitionSha256: _sha,
      schemaVersion: _version,
      scope: _scope,
      ...definition
    } = request;
    request.definitionSha256 = digestPolicyEvaluationRequestDefinition(scope, definition);
    const jobId = `policy_recovery_job_${kind}`;
    let graph = (await control.createJob({ request, jobId })).snapshot;
    if (kind !== "queued") {
      graph = await worker.claimJob({
        scope,
        jobId,
        workerId: `policy_worker_${kind}`,
        attemptId: `policy_attempt_${kind}`,
        leaseId: `policy_lease_${kind}`,
      });
      graph = (
        await worker.reserveWork({
          scope,
          fence: graph.job.currentLease!.mutationFence,
          reservationId: `policy_reservation_${kind}`,
          delta: { ...graph.usage, reads: 1, recordBytes: 128 },
        })
      ).snapshot;
    }
    if (kind === "acquisition" || kind === "budget_exhausted")
      graph = (
        await new PostgresPolicyAcquisitionRepository(sourcePool).reserveAcquisition({
          scope,
          fence: graph.job.currentLease!.mutationFence,
          allowanceId: `policy_recovery_acquisition_allowance_${kind}`,
        })
      ).snapshot;
    if (kind === "retry" || kind === "failed" || kind === "budget_exhausted")
      graph = await worker.interruptJob({
        scope,
        fence: graph.job.currentLease!.mutationFence,
        reason: "worker_interrupted",
      });
    if (kind === "timed_out") {
      await expect
        .poll(
          async () => {
            const cut = await sourcePool.query<{ elapsed: boolean }>(
              "SELECT clock_timestamp() >= $1::timestamptz AS elapsed",
              [graph.job.deadlineAt],
            );
            return cut.rows[0]!.elapsed;
          },
          { timeout: 3000, interval: 25 },
        )
        .toBe(true);
      graph = await worker.reclaimJob({ scope, jobId });
    }
    if (kind === "failed" || kind === "timed_out" || kind === "budget_exhausted") {
      expect(graph.job.status).toBe(kind);
      expect(graph.job.terminal).toMatchObject({
        status: kind,
        code:
          kind === "failed"
            ? "retries_exhausted"
            : kind === "timed_out"
              ? "deadline_reached"
              : "budget_limit_reached",
      });
      expect(graph.usage.reads).toBeGreaterThan(0);
      expect(graph.usage.recordBytes).toBeGreaterThanOrEqual(128);
      expect(graph.job.currentLease).toBeNull();
      if (kind === "budget_exhausted") expect(graph.acquisitionAllowance).toBeNull();
      else expect(graph.acquisitionAllowance).toBeUndefined();
    }
    if (kind === "cancelled")
      graph = await control.cancelJob({
        scope,
        jobId,
        cancellationId: "policy_cancel_original",
        principalId: "principal_controller",
        reason: "operator_requested",
      });
    graphs.push(graph);
  }
  policyJobRecoveryFixtures = graphs;
  if (!releaseCandidateRecoveryState) throw new Error("Expected actual candidate recovery graph");
  const policy = releasePolicyRepositoryFixture("recovery_snapshot_policy", scope);
  await new PostgresReleasePolicyRepository(sourcePool).publishReleasePolicy(policy);
  // Keep the original sealed fixture and add a real completed result instead of excluding
  // empty new tables from the independent authoritative recovery inventory.
  for (const kind of ["sealed", "running", "completed"] as const) {
    const request = policyJobConformanceRequest(scope);
    request.evaluationRequestId = `policy_recovery_request_${kind}`;
    request.candidate = releaseCandidateReference(releaseCandidateRecoveryState.candidate);
    request.policy = releasePolicyReference(policy);
    request.limits.maxAcquisitionRecords = 50000;
    request.limits.leaseDurationMilliseconds = 60000;
    const {
      scope: _scope,
      schemaVersion: _version,
      createdAt: _at,
      createdByPrincipalId: _by,
      definitionSha256: _sha,
      ...definition
    } = request;
    request.definitionSha256 = digestPolicyEvaluationRequestDefinition(scope, definition);
    const created = await control.createJob({ request, jobId: `policy_recovery_job_${kind}` });
    const claimed = await worker.claimJob({
      scope,
      jobId: created.snapshot.job.jobId,
      workerId: `policy_worker_${kind}`,
      attemptId: `policy_attempt_${kind}`,
      leaseId: `policy_lease_${kind}`,
    });
    const native = createPolicyPostgresPool({
      connectionString: databaseUrl,
      maxConnections: 4,
      onIdleError: (error) => {
        throw error;
      },
    });
    try {
      const evaluation = new PostgresEvaluationRepository(sourcePool);
      const comparison = new PostgresComparisonRepository(sourcePool);
      const candidates = new PostgresReleaseCandidateRepository(sourcePool);
      const policies = new PostgresReleasePolicyRepository(sourcePool);
      const datasets = new PostgresRegressionVersionRepository(sourcePool);
      const sealed = await sealPolicyEvaluationSnapshot(
        created.snapshot.request,
        {
          ...artifactPrincipal(),
          principalId: `policy_worker_${kind}`,
          principalType: "service",
          capabilities: ["artifact:read", "artifact:read:restricted", "policy:evaluation:execute"],
          authentication: {
            method: "service_token",
            credentialId: "credential_recovery_policy",
            authenticatedAt: new Date().toISOString(),
          },
        },
        {
          control: {
            comparison,
            releaseCandidate: candidates,
            releasePolicy: policies,
            installationBinding: new StaticPolicyInstallationBindingResolver([]),
          },
          evidence: {
            evaluation,
            modelAssurance: new PostgresModelAssuranceRepository(sourcePool),
          },
          datasets,
          replayDefinitions: new PostgresReplayDefinitionRepository(sourcePool),
          replayResults: new PostgresReplayJobControlRepository(sourcePool),
          runtimeDefinitions: new StaticRuntimeDefinitionCatalogue([]),
          implementationRegistrations: new StaticEvaluationImplementationRegistrationCatalogue([]),
          qualificationPolicies: new StaticQualificationPolicyCatalogue([]),
          endpointProfiles: new StaticEndpointProfileCatalogue([]),
          protocolDefinitions: new StaticProtocolDefinitionCatalogue([]),
          logicalRoots: {
            evaluation,
            comparison,
            releaseCandidate: candidates,
            releasePolicy: policies,
            datasets,
          },
        },
        new PostgresEvidenceRepository(sourcePool),
        {
          catalog: new PostgresArtifactCatalogRepository(sourcePool),
          objects: sourceObjects,
          encryption: new ArtifactCipher(
            new LocalArtifactKeyring({
              activeKeyId: artifactKeyId,
              keys: {
                [artifactKeyId]: artifactKeyMaterial,
                [rotatedArtifactKeyId]: rotatedArtifactKeyMaterial,
              },
            }),
          ),
          clock: { now: () => new Date() },
        },
        {
          manifestId: `manifest_recovery_${kind}`,
          snapshotId: `snapshot_recovery_${kind}`,
          fence: claimed.job.currentLease!.mutationFence,
          transactions: new PostgresPolicySnapshotTransactions(native),
        },
      );
      const material = await readCompletePolicyEvaluationSnapshot(
        new PostgresPolicySnapshotRepository(native),
        {
          scope,
          job: { jobId: sealed.job.job.jobId, definitionSha256: sealed.job.job.definitionSha256 },
          request: sealed.job.job.request,
          snapshot: sealed.job.job.snapshot!,
        },
      );
      if (!material) throw new Error("Missing original native policy snapshot pages");
      policySnapshotRecoveryFixtures.set(sealed.job.job.jobId, material);
      if (kind !== "sealed") {
        const fence = claimed.job.currentLease!.mutationFence;
        const computing = new PostgresPolicyEvaluationJobWorkerRepository(native);
        const started = await computing.startComputation({ scope, fence });
        const pages = material.pageSet.pages;
        const {
          scope: _scope,
          schemaVersion: _version,
          definitionSha256: _digest,
          sealedAt: _sealed,
          sealedByPrincipalId: _principal,
          jobId: _job,
          attemptId: _attempt,
          workerId: _worker,
          leaseId: _lease,
          fencingToken: _fence,
          recoveryEpoch: _epoch,
          recordedAt: _receipt,
          ...snapshotDefinition
        } = sealed.snapshot;
        const pageSet: PolicyEvaluationSnapshotPageSet = {
          scope,
          definition: snapshotDefinition,
          definitionSha256: sealed.snapshot.definitionSha256,
          pages,
        };
        const { inputs } = validatePolicyEvaluationSnapshotRecord({
          expected: {
            scope,
            jobId: started.job.jobId,
            request: started.job.request,
            snapshot: started.job.snapshot!,
          },
          record: sealed.snapshot,
          pageSet,
        });
        const reserved = await computing.reserveWork({
          scope,
          fence,
          reservationId: `reservation_recovery_${kind}_rules`,
          delta: {
            reads: 0,
            records: 0,
            recordBytes: 0,
            references: 0,
            referenceBytes: 0,
            artifactReadBytes: 0,
            ruleEvaluations: inputs.rules.ruleCount,
          },
        });
        if (kind === "completed") {
          const completed = await new PostgresPolicyEvaluationResultRepository(
            native,
          ).publishResult({
            scope,
            fence,
            evaluationId: "evaluation_recovery_completed",
            pageSet,
          });
          expect(completed.created).toBe(true);
          policyJobRecoveryFixtures = [...policyJobRecoveryFixtures, completed.snapshot];
          policyResultRecoveryFixture = { pageSet, evaluation: completed.evaluation };
        } else {
          expect(reserved.snapshot.job.status).toBe("running");
          expect(reserved.snapshot.usage.ruleEvaluations).toBe(inputs.rules.ruleCount);
          expect(reserved.snapshot.job.result).toBeNull();
          policyJobRecoveryFixtures = [...policyJobRecoveryFixtures, reserved.snapshot];
        }
      } else policyJobRecoveryFixtures = [...policyJobRecoveryFixtures, sealed.job];
    } finally {
      await native.end();
    }
  }
  expect([...new Set(policyJobRecoveryFixtures.map((graph) => graph.job.status))].sort()).toEqual(
    [...PolicyEvaluationJobStatusSchema.options].sort(),
  );
}

function recoveryRow(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("Recovery row is not an object");
  return raw as Record<string, unknown>;
}
function nativeJsonTime(utc: string): string {
  // PostgreSQL JSON timestamptz is UTC +00:00 with insignificant fractional zeros removed.
  return utc
    .replace(/\.0+Z$/u, "Z")
    .replace(/(\.\d*?[1-9])0+Z$/u, "$1Z")
    .replace(/Z$/u, "+00:00");
}
/** Independently reconstruct every changed policy row/event; no policy table is excluded. */
function expectedPolicyRecoveredSnapshot(
  source: AuthoritativeSnapshot,
  restored: AuthoritativeSnapshot,
): AuthoritativeSnapshot {
  const tables = structuredClone(source.tables) as Record<string, unknown[]>;
  const jobs = tables["proofstack_policy_evaluation_jobs"]!;
  const attempts = tables["proofstack_policy_evaluation_attempts"]!;
  const history = tables["proofstack_policy_evaluation_job_history"]!;
  const outbox = tables["proofstack_outbox"]!;
  const sequences = structuredClone(source.sequences);
  const outboxSequence = sequences.find(
    (row) => row.sequencename === "proofstack_outbox_outbox_id_seq",
  )!;
  if (outboxSequence.last_value === null) throw new Error("Seeded outbox sequence is missing");
  let outboxLast = BigInt(outboxSequence.last_value);
  const restoredJobs = restored.tables["proofstack_policy_evaluation_jobs"]!.map(recoveryRow);
  for (const previous of policyJobRecoveryFixtures) {
    const restoredRow = restoredJobs.find((row) => row["job_id"] === previous.job.jobId)!;
    const actual = PolicyEvaluationJobSnapshotSchema.parse(restoredRow["snapshot"]);
    const epoch = previous.job.recoveryEpoch + 1;
    if (previous.job.terminal === null) expect(actual.job.recoveryEpoch).toBe(epoch);
    const next = recoverPolicyEvaluationJob({
      snapshot: previous,
      now: actual.job.updatedAt,
      recoveryEpoch: epoch,
    });
    expect(actual).toEqual(next);
    if (previous.job.terminal !== null) continue;
    for (const intent of buildPolicyEvaluationJobOutboxIntents(previous, next)) {
      outboxLast++;
      const retained = restored.tables["proofstack_outbox"]!.map(recoveryRow).find(
        (row) =>
          row["tenant_id"] === intent.tenantId &&
          row["aggregate_id"] === intent.aggregateId &&
          row["event_type"] === intent.eventType,
      )!;
      expect(retained, "Recovery terminal intent must exist").toBeDefined();
      const availableAt = retained["available_at"] as string;
      expect(Date.parse(availableAt)).toBeGreaterThanOrEqual(Date.parse(intent.createdAt));
      outbox.push({
        tenant_id: intent.tenantId,
        outbox_id: Number(outboxLast),
        schema_version: intent.schemaVersion,
        event_type: intent.eventType,
        aggregate_type: intent.aggregateType,
        aggregate_id: intent.aggregateId,
        payload: intent.payload,
        created_at: nativeJsonTime(intent.createdAt),
        available_at: availableAt,
        attempt_count: 0,
        lease_token: null,
        lease_owner: null,
        lease_expires_at: null,
        published_at: null,
        last_error: null,
      });
    }
    if (previous.acquisitionAllowance) {
      const allowances = tables["proofstack_policy_acquisition_allowances"]!;
      const index = allowances.findIndex(
        (row) => recoveryRow(row)["job_id"] === previous.job.jobId,
      );
      expect(index).toBeGreaterThanOrEqual(0);
      allowances[index] = {
        ...recoveryRow(allowances[index]),
        state: "uncertain",
        closed_at: nativeJsonTime(next.attempts.at(-1)!.closure!.committedAt),
        requires_live_commit: false,
      };
    }
    const jobIndex = jobs.findIndex((row) => recoveryRow(row)["job_id"] === previous.job.jobId);
    jobs[jobIndex] = {
      ...recoveryRow(jobs[jobIndex]),
      status: next.job.status,
      state_version: next.job.stateVersion,
      recovery_epoch: next.job.recoveryEpoch,
      updated_at: nativeJsonTime(next.job.updatedAt),
      attempt_id: null,
      lease_id: null,
      worker_id: null,
      lease_expires_at: null,
      attempt_deadline_at: null,
      retry_at: next.job.retryAt === null ? null : nativeJsonTime(next.job.retryAt),
      usage_reads: next.usage.reads,
      usage_records: next.usage.records,
      usage_references: next.usage.references,
      usage_record_bytes: next.usage.recordBytes,
      usage_reference_bytes: next.usage.referenceBytes,
      usage_artifact_bytes: next.usage.artifactReadBytes,
      usage_rule_evaluations: next.usage.ruleEvaluations,
      snapshot: next,
    };
    for (let i = 0; i < attempts.length; i++) {
      const row = recoveryRow(attempts[i]);
      if (row["job_id"] !== previous.job.jobId) continue;
      const attempt = next.attempts.find(
        (value) => value.mutationFence.attemptId === row["attempt_id"],
      )!;
      attempts[i] = {
        ...row,
        attempt,
        closed_at: attempt.closure === null ? null : nativeJsonTime(attempt.closure.committedAt),
      };
    }
    const previousEntry = history
      .map(recoveryRow)
      .find(
        (row) =>
          row["job_id"] === previous.job.jobId && row["sequence"] === previous.job.stateVersion - 1,
      )!["entry"] as PolicyEvaluationJobHistoryEntry;
    const entry = createPolicyEvaluationJobHistoryEntry({
      previous,
      previousEntry,
      next,
      operation: { kind: "recovery", recoveryEpoch: epoch },
    });
    history.push({
      tenant_id: scope.tenantId,
      project_id: scope.projectId,
      environment_id: scope.environmentId,
      job_id: next.job.jobId,
      sequence: entry.definition.sequence,
      entry_sha256: entry.entrySha256,
      previous_entry_sha256: entry.definition.predecessorEntrySha256,
      graph_sha256: entry.definition.graphSha256,
      committed_at: nativeJsonTime(entry.definition.committedAt),
      operation: "recovery",
      canonical_utf8: Buffer.from(encodePolicyEvaluationJobHistoryEntry(entry.definition)).toString(
        "utf8",
      ),
      entry,
    });
  }
  return {
    sequences: sequences.map((row) =>
      row === outboxSequence ? { ...row, last_value: String(outboxLast) } : row,
    ),
    tables,
  };
}

interface AuthoritativeSnapshot {
  readonly sequences: readonly SequenceSnapshotRow[];
  readonly tables: Readonly<Record<string, readonly unknown[]>>;
}

interface StoredRegressionIntentRow {
  readonly aggregate_id: string;
  readonly aggregate_type: string;
  readonly created_at: string;
  readonly event_type: string;
  readonly payload: unknown;
  readonly schema_version: string;
  readonly tenant_id: string;
}

function requiredRegressionCatalogState(): NonNullable<typeof regressionCatalogState> {
  if (!regressionCatalogState) throw new Error("Recovery regression catalog was not seeded");
  return regressionCatalogState;
}

function requiredRecordedRecoveryState(): NonNullable<typeof recordedRecoveryState> {
  if (!recordedRecoveryState) throw new Error("Recorded recovery fixtures were not seeded");
  return recordedRecoveryState;
}

function requiredReplayRecoveryState(): NonNullable<typeof replayRecoveryState> {
  if (!replayRecoveryState) throw new Error("Replay recovery authority was not seeded");
  return replayRecoveryState;
}

function requiredWorkflowRecoverySummary(): Workflow1AcceptanceSummary {
  if (!workflowRecoverySummary) throw new Error("Workflow 1 recovery graph was not seeded");
  return workflowRecoverySummary;
}

function requiredReleaseCandidateRecoveryState(): NonNullable<
  typeof releaseCandidateRecoveryState
> {
  if (!releaseCandidateRecoveryState) {
    throw new Error("Recovery release candidate graph was not seeded");
  }
  return releaseCandidateRecoveryState;
}

function requiredReleasePolicyRecoveryState(): NonNullable<typeof releasePolicyRecoveryState> {
  if (!releasePolicyRecoveryState) {
    throw new Error("Recovery release policy graph was not seeded");
  }
  return releasePolicyRecoveryState;
}

async function verifyRestoredPolicyRuntimeAuthority(
  roles: RuntimeRoleProvisioningOptions,
): Promise<void> {
  const graph = requiredReleasePolicyRecoveryState();
  const policyScope = graph.policy.scope;
  const policyPool = new Pool({
    connectionString: databaseUrlForRole(restoredDatabaseUrl, roles.policyAuthor),
    max: 1,
  });
  const substitutePool = new Pool({
    connectionString: databaseUrlForRole(restoredDatabaseUrl, roles.api),
    max: 1,
  });
  const repository = new PostgresReleasePolicyRepository(policyPool);
  const counts = async () => {
    const result = await restoredPool.query<{
      readonly lifecycle_count: number;
      readonly outbox_count: number;
      readonly policy_count: number;
    }>(
      `SELECT
         (SELECT count(*)::integer FROM public.proofstack_release_policies
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS policy_count,
         (SELECT count(*)::integer FROM public.proofstack_release_policy_lifecycle_events
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS lifecycle_count,
         (SELECT count(*)::integer FROM public.proofstack_outbox
          WHERE tenant_id = $1
            AND payload #>> '{record,scope,projectId}' = $2
            AND payload #>> '{record,scope,environmentId}' = $3
            AND aggregate_type IN ('release_policy', 'release_policy_lifecycle')) AS outbox_count`,
      [policyScope.tenantId, policyScope.projectId, policyScope.environmentId],
    );
    const value = result.rows[0];
    if (!value) throw new Error("Expected restored policy graph counts");
    return value;
  };

  try {
    const privileges = await restoredPool.query<{
      readonly lifecycle_intent: boolean;
      readonly lifecycle_publish: boolean;
      readonly policy_intent: boolean;
      readonly policy_publish: boolean;
      readonly private_lifecycle: boolean;
      readonly private_policy: boolean;
      readonly role_name: string;
    }>(
      `SELECT role_name,
         has_function_privilege(role_name, 'public.proofstack_publish_release_policy(jsonb)', 'EXECUTE')
           AS policy_publish,
         has_function_privilege(role_name, 'public.proofstack_publish_release_policy_lifecycle(jsonb)', 'EXECUTE')
           AS lifecycle_publish,
         has_function_privilege(role_name, 'public.proofstack_release_policy_intent_status(text,text,jsonb,timestamptz)', 'EXECUTE')
           AS policy_intent,
         has_function_privilege(role_name, 'public.proofstack_release_policy_lifecycle_intent_status(text,text,jsonb,timestamptz)', 'EXECUTE')
           AS lifecycle_intent,
         has_function_privilege(role_name, 'public.proofstack_insert_release_policy(jsonb)', 'EXECUTE')
           AS private_policy,
         has_function_privilege(role_name, 'public.proofstack_insert_release_policy_lifecycle(jsonb)', 'EXECUTE')
           AS private_lifecycle
       FROM unnest($1::text[]) AS runtime_role(role_name)
       ORDER BY role_name COLLATE "C"`,
      [Object.values(roles).map(({ name }) => name)],
    );
    expect(privileges.rows).toEqual(
      Object.entries(roles)
        .map(([kind, { name }]) => ({
          lifecycle_intent: kind === "policyAuthor" || kind === "policyEvaluator",
          lifecycle_publish: kind === "policyAuthor",
          policy_intent: kind === "policyAuthor" || kind === "policyEvaluator",
          policy_publish: kind === "policyAuthor",
          private_lifecycle: false,
          private_policy: false,
          role_name: name,
        }))
        .sort((left, right) =>
          Buffer.compare(Buffer.from(left.role_name, "utf8"), Buffer.from(right.role_name, "utf8")),
        ),
    );
    await expect(
      policyPool.query(`SELECT rolname, rolsuper, rolbypassrls, rolinherit,
        EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS has_memberships
        FROM pg_roles WHERE rolname = current_user`),
    ).resolves.toMatchObject({
      rows: [
        {
          has_memberships: false,
          rolbypassrls: false,
          rolinherit: false,
          rolname: roles.policyAuthor.name,
          rolsuper: false,
        },
      ],
    });

    const before = await counts();
    for (const policy of [graph.policy, graph.successor]) {
      await expect(
        repository.findReleasePolicy(policyScope, policy.policyVersionId),
      ).resolves.toEqual(policy);
      await expect(repository.publishReleasePolicy(structuredClone(policy))).resolves.toEqual({
        created: false,
        policy,
      });
    }
    await expect(
      repository.findReleasePolicyLifecycleEvent(policyScope, graph.supersession.eventId),
    ).resolves.toEqual(graph.supersession);
    await expect(
      repository.listReleasePolicyLifecycleEvents(policyScope, graph.policy.policyVersionId),
    ).resolves.toEqual([graph.supersession]);
    await expect(
      repository.publishReleasePolicyLifecycleEvent(structuredClone(graph.supersession)),
    ).resolves.toEqual({ created: false, event: graph.supersession });
    await expect(counts()).resolves.toEqual(before);

    for (const hiddenScope of [
      { ...policyScope, tenantId: "ten_policy_restore_hidden" },
      { ...policyScope, projectId: "prj_policy_restore_hidden" },
      { ...policyScope, environmentId: "env_policy_restore_hidden" },
    ]) {
      await expect(
        repository.findReleasePolicy(hiddenScope, graph.policy.policyVersionId),
      ).resolves.toBeNull();
      await expect(
        repository.findReleasePolicyLifecycleEvent(hiddenScope, graph.supersession.eventId),
      ).resolves.toBeNull();
      await expect(
        repository.listReleasePolicyLifecycleEvents(hiddenScope, graph.policy.policyVersionId),
      ).resolves.toEqual([]);
    }
    await expect(
      policyPool.query(`SELECT
        (SELECT count(*)::integer FROM public.proofstack_release_policies) AS policy_count,
        (SELECT count(*)::integer FROM public.proofstack_release_policy_lifecycle_events) AS lifecycle_count`),
    ).resolves.toMatchObject({ rows: [{ lifecycle_count: 0, policy_count: 0 }] });
    await expect(
      substitutePool.query("SELECT public.proofstack_publish_release_policy(NULL::jsonb)"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      substitutePool.query(
        "SELECT public.proofstack_publish_release_policy_lifecycle(NULL::jsonb)",
      ),
    ).rejects.toMatchObject({ code: "42501" });

    const appended = releasePolicyRepositoryFixture("recovery_policy_append", policyScope, {
      policyId: graph.policy.policyId,
      policyVersionId: "policy_recovery_post_restore_v3",
      predecessor: {
        definitionSha256: graph.successor.definitionSha256,
        policyId: graph.successor.policyId,
        policyVersionId: graph.successor.policyVersionId,
      },
      publishedAt: "2026-09-07T04:00:00.000Z",
      semanticVersion: "1.0.2",
    });
    const withdrawal = releasePolicyLifecycleFixture("recovery_policy_append", appended, {
      occurredAt: "2026-09-07T05:00:00.000Z",
    });
    await expect(repository.publishReleasePolicy(appended)).resolves.toEqual({
      created: true,
      policy: appended,
    });
    await expect(repository.publishReleasePolicyLifecycleEvent(withdrawal)).resolves.toEqual({
      created: true,
      event: withdrawal,
    });
    await expect(repository.publishReleasePolicy(appended)).resolves.toEqual({
      created: false,
      policy: appended,
    });
    await expect(repository.publishReleasePolicyLifecycleEvent(withdrawal)).resolves.toEqual({
      created: false,
      event: withdrawal,
    });
    await expect(
      repository.findReleasePolicy(policyScope, appended.policyVersionId),
    ).resolves.toEqual(appended);
    await expect(
      repository.findReleasePolicyLifecycleEvent(policyScope, withdrawal.eventId),
    ).resolves.toEqual(withdrawal);
    await expect(counts()).resolves.toEqual({
      lifecycle_count: before.lifecycle_count + 1,
      outbox_count: before.outbox_count + 2,
      policy_count: before.policy_count + 1,
    });
    await expect(
      repository.findReleasePolicy(policyScope, graph.policy.policyVersionId),
    ).resolves.toEqual(graph.policy);
    await expect(
      repository.listReleasePolicyLifecycleEvents(policyScope, graph.policy.policyVersionId),
    ).resolves.toEqual([graph.supersession]);
  } finally {
    await Promise.all([policyPool.end(), substitutePool.end()]);
  }
}

async function emptyRecoveryBucket(bucket: string): Promise<void> {
  while (true) {
    const page = await bucketClient.send(new ListObjectsV2Command({ Bucket: bucket }));
    const objects = (page.Contents ?? []).flatMap(({ Key }) => (Key ? [{ Key }] : []));
    if (objects.length === 0) return;
    const deleted = await bucketClient.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }),
    );
    expect(deleted.Errors ?? []).toEqual([]);
  }
}

function intentOrderKey(intent: RegressionVersionPublishedOutboxIntent): Buffer {
  return Buffer.from(`${intent.eventType}\0${intent.aggregateType}\0${intent.aggregateId}`, "utf8");
}

function expectedRegressionPublicationIntents(): readonly RegressionVersionPublishedOutboxIntent[] {
  const state = requiredRegressionCatalogState();
  const recorded = requiredRecordedRecoveryState();
  return [
    buildRegressionFixtureVersionPublishedOutboxIntent(state.fixtureRoot),
    buildRegressionFixtureVersionPublishedOutboxIntent(state.secondFixtureRoot),
    buildRegressionFixtureVersionPublishedOutboxIntent(state.fixtureChild),
    buildRegressionDatasetVersionPublishedOutboxIntent(state.datasetRoot),
    buildRegressionDatasetVersionPublishedOutboxIntent(state.datasetChild),
    buildRecordedInteractionFixtureVersionPublishedOutboxIntent(recorded.availableVersion),
    buildRecordedInteractionFixtureVersionPublishedOutboxIntent(recorded.revokedVersion),
  ].sort((left, right) => Buffer.compare(intentOrderKey(left), intentOrderKey(right)));
}

async function regressionPublicationIntents(
  database: Pool,
): Promise<readonly RegressionVersionPublishedOutboxIntent[]> {
  const result = await database.query<StoredRegressionIntentRow>(`
    SELECT
      tenant_id,
      event_type,
      aggregate_type,
      aggregate_id,
      schema_version,
      payload,
      to_char(
        created_at AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ) AS created_at
    FROM public.proofstack_outbox
    WHERE tenant_id = 'ten_recovery'
      AND event_type IN (
        'regression.fixture-version.published',
        'regression.dataset-version.published'
      )
  `);
  return result.rows
    .map((row) => ({
      aggregateId: row.aggregate_id,
      aggregateType: row.aggregate_type,
      createdAt: row.created_at,
      eventType: row.event_type,
      payload: row.payload,
      schemaVersion: row.schema_version,
      tenantId: row.tenant_id,
    }))
    .map((intent) => intent as RegressionVersionPublishedOutboxIntent)
    .sort((left, right) => Buffer.compare(intentOrderKey(left), intentOrderKey(right)));
}

async function authoritativeSnapshot(pool: Pool): Promise<AuthoritativeSnapshot> {
  const tables = await pool.query<TableNamesRow>(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name LIKE 'proofstack_%'
    ORDER BY table_name
  `);
  expect(tables.rows.map(({ table_name }) => table_name)).toEqual(EXPECTED_TABLES);
  const contents: Record<string, readonly unknown[]> = {};
  for (const { table_name: tableName } of tables.rows) {
    const result = await pool.query<JsonRowsRow>(`
      SELECT jsonb_agg(to_jsonb(row_data) ORDER BY to_jsonb(row_data)::text) AS rows
      FROM public.${quotedIdentifier(tableName)} AS row_data
    `);
    const rows = result.rows[0]?.rows ?? [];
    if (tableName !== "proofstack_replay_recovery_events") {
      expect(
        rows.length,
        `${tableName} must contain representative recovery state`,
      ).toBeGreaterThan(0);
    }
    contents[tableName] = rows;
  }
  const sequences = await pool.query<SequenceSnapshotRow>(`
    SELECT sequencename, last_value::text
    FROM pg_sequences
    WHERE schemaname = 'public' AND sequencename LIKE 'proofstack_%'
    ORDER BY sequencename
  `);
  expect(sequences.rows.length).toBeGreaterThan(0);
  return { sequences: sequences.rows, tables: contents };
}

function snapshotWithoutRecoveryTransitions(
  snapshot: AuthoritativeSnapshot,
): AuthoritativeSnapshot {
  const recovery = requiredReplayRecoveryState();
  const transitionalJobIds = new Set([recovery.queuedJobId, recovery.runningJobId]);
  const tables: Record<string, readonly unknown[]> & {
    proofstack_recovery_state?: readonly unknown[];
    proofstack_replay_jobs?: readonly unknown[];
    proofstack_replay_recovery_events?: readonly unknown[];
  } = { ...snapshot.tables };
  delete tables.proofstack_recovery_state;
  delete tables.proofstack_replay_recovery_events;
  tables.proofstack_replay_jobs = (tables.proofstack_replay_jobs ?? []).filter((row) => {
    if (typeof row !== "object" || row === null || Array.isArray(row) || !("job_id" in row)) {
      return true;
    }
    return !transitionalJobIds.has(String(row.job_id));
  });
  for (const [name, rows] of Object.entries(tables))
    tables[name] = [...rows].sort((left, right) =>
      Buffer.compare(
        Buffer.from(serializeEvaluationCanonicalJson(left)),
        Buffer.from(serializeEvaluationCanonicalJson(right)),
      ),
    );
  return { sequences: snapshot.sequences, tables };
}

function runtimeRoleOptions(): RuntimeRoleProvisioningOptions {
  const role = (purpose: string) => `proofstack_rr_${purpose}_${runKey}`;
  const options = {
    api: { name: role("api"), password: `recovery-api-${runKey}` },
    artifact: { name: role("artifact"), password: `recovery-artifact-${runKey}` },
    consumer: { name: role("consumer"), password: `recovery-consumer-${runKey}` },
    evaluationWorker: {
      name: role("evaluation"),
      password: `recovery-evaluation-${runKey}`,
    },
    humanReviewer: { name: role("human"), password: `recovery-human-${runKey}` },
    identity: { name: role("identity"), password: `recovery-identity-${runKey}` },
    modelEvaluationWorker: {
      name: role("model"),
      password: `recovery-model-${runKey}`,
    },
    policyAuthor: {
      name: role("policy"),
      password: `recovery-policy-${runKey}`,
    },
    policyEvaluationControl: {
      name: role("policy_control"),
      password: `recovery-policy-control-${runKey}`,
    },
    policyEvaluator: {
      name: role("policy_evaluator"),
      password: `recovery-policy-evaluator-${runKey}`,
    },
    publisher: { name: role("publisher"), password: `recovery-publisher-${runKey}` },
    replayWorker: { name: role("worker"), password: `recovery-replay-worker-${runKey}` },
  } satisfies RuntimeRoleProvisioningOptions;
  managedRoles.push(...Object.values(options).map(({ name }) => name));
  return options;
}

async function verifyRestoredOperationalPolicyJobs(
  roles: RuntimeRoleProvisioningOptions,
): Promise<void> {
  if (!roles.policyEvaluationControl || !roles.policyEvaluator)
    throw new Error("Policy restore role pair is missing");
  const connect = (credentials: { readonly name: string; readonly password: string }) => {
    const url = new URL(restoredDatabaseUrl);
    url.username = credentials.name;
    url.password = credentials.password;
    const pool = new Pool({
      connectionString: url.toString(),
      max: 2,
      connectionTimeoutMillis: 500,
    });
    runtimePools.push(pool);
    return pool;
  };
  const controlPool = connect(roles.policyEvaluationControl),
    workerPool = connect(roles.policyEvaluator);
  const control = new PostgresPolicyEvaluationJobControlRepository(controlPool);
  const worker = new PostgresPolicyEvaluationJobWorkerRepository(workerPool);
  for (const original of policyJobRecoveryFixtures) {
    const restored = (await control.findJob(scope, original.job.jobId))!;
    expect(restored.request).toEqual(original.request);
    if (original.acquisitionAllowance) {
      expect(restored.job.status).toBe("budget_exhausted");
      expect(restored.acquisitionAllowance).toBeNull();
      expect(restored.usage.reads).toBe(original.request.limits.maxAcquisitionRecords);
      expect(restored.usage.recordBytes + restored.usage.referenceBytes).toBe(
        original.request.limits.maxAcquisitionRecordBytes,
      );
    } else expect(restored.usage).toEqual(original.usage);
    expect(restored.job.snapshot).toEqual(original.job.snapshot);
    const oldHead = (await new PostgresPolicyEvaluationJobControlRepository(
      sourcePool,
    ).findHistoryHead(scope, original.job.jobId))!;
    for (
      let pageIndex = 0;
      pageIndex <= Math.floor(oldHead.sequence / POLICY_EVALUATION_JOB_HISTORY_PAGE_SIZE);
      pageIndex++
    ) {
      const originalPage = await new PostgresPolicyEvaluationJobControlRepository(
        sourcePool,
      ).readHistoryPage(oldHead, pageIndex);
      expect(await control.readHistoryPage(oldHead, pageIndex)).toEqual(originalPage);
    }
    if (original.job.snapshot) {
      const material = policySnapshotRecoveryFixtures.get(original.job.jobId);
      expect(material).toBeDefined();
      expect(
        await readCompletePolicyEvaluationSnapshot(
          new PostgresPolicySnapshotRepository(controlPool),
          {
            scope,
            job: { jobId: original.job.jobId, definitionSha256: original.job.definitionSha256 },
            request: original.job.request,
            snapshot: original.job.snapshot,
          },
        ),
      ).toEqual(material);
      if (original.job.status === "running") {
        expect(restored.job.status).toBe("retry_ready");
        expect(restored.job.result).toBeNull();
        expect(restored.attempts.at(-1)!.closure).toMatchObject({
          status: "interrupted",
          reason: "worker_interrupted",
        });
        await expect(
          new PostgresPolicyEvaluationResultRepository(workerPool).publishResult({
            scope,
            fence: original.job.currentLease!.mutationFence,
            evaluationId: "evaluation_recovery_stale_running",
            pageSet: material!.pageSet,
          }),
        ).rejects.toThrow();
      }
    }
    if (original.job.terminal !== null) expect(restored).toEqual(original);
    else {
      expect(restored.job.recoveryEpoch).toBe(original.job.recoveryEpoch + 1);
      expect(restored.job.currentLease).toBeNull();
      if (original.job.currentLease) {
        const fence = original.job.currentLease.mutationFence;
        await expect(worker.heartbeatJob({ scope, fence })).rejects.toThrow();
        await expect(worker.startComputation({ scope, fence })).rejects.toThrow();
        await expect(
          worker.reserveWork({
            scope,
            fence,
            reservationId: `reservation_recovery_stale_${original.job.jobId}`,
            delta: { ...original.usage, reads: 1 },
          }),
        ).rejects.toThrow();
      }
    }
  }
  if (!policyResultRecoveryFixture)
    throw new Error("Missing actual completed policy recovery fixture");
  const originalResult = policyResultRecoveryFixture.evaluation;
  const results = new PostgresPolicyEvaluationResultRepository(controlPool);
  expect(
    await results.findResult(scope, originalResult.jobId, policyResultRecoveryFixture.pageSet),
  ).toEqual(originalResult);
  const fence = {
    jobId: originalResult.jobId,
    attemptId: originalResult.attemptId,
    workerId: originalResult.workerId,
    leaseId: originalResult.leaseId,
    fencingToken: originalResult.fencingToken,
    recoveryEpoch: originalResult.recoveryEpoch,
  };
  const retry = await new PostgresPolicyEvaluationResultRepository(workerPool).publishResult({
    scope,
    fence,
    evaluationId: originalResult.evaluationId,
    pageSet: policyResultRecoveryFixture.pageSet,
  });
  expect(retry.created).toBe(false);
  expect(retry.evaluation).toEqual(originalResult);
  expect(retry.snapshot).toEqual(
    policyJobRecoveryFixtures.find((value) => value.job.jobId === originalResult.jobId),
  );
  const original = policyJobRecoveryFixtures.find((value) => value.job.status === "acquiring")!;
  const restored = (await control.findJob(scope, original.job.jobId))!;
  expect(restored.attempts[0]!.closure).toMatchObject({
    status: "interrupted",
    reason: "worker_interrupted",
  });
  await expect(
    worker.heartbeatJob({ scope, fence: original.job.currentLease!.mutationFence }),
  ).rejects.toThrow();
  await expect(
    workerPool.query("SELECT public.proofstack_recover_policy_evaluation_job($1)", [
      original.job.jobId,
    ]),
  ).rejects.toThrow();
  await expect(
    workerPool.query("UPDATE public.proofstack_policy_evaluation_jobs SET recovery_epoch=0"),
  ).rejects.toThrow();
  // Genuine elapsed readiness: the recovery cut remains native DB time.
  const wait = Math.max(0, Date.parse(restored.job.retryAt!) - Date.now()) + 10;
  await new Promise((resolve) => setTimeout(resolve, wait));
  const claimed = await worker.claimJob({
    scope,
    jobId: original.job.jobId,
    workerId: "policy_worker_restored",
    attemptId: "policy_attempt_restored",
    leaseId: "policy_lease_restored",
  });
  expect(claimed.job.currentLease!.mutationFence.recoveryEpoch).toBe(
    original.job.recoveryEpoch + 1,
  );
  expect(claimed.job.lastFencingToken).toBe(original.job.lastFencingToken + 1);
  expect(claimed.request).toEqual(original.request);
  expect(claimed.usage).toEqual(original.usage);
}

beforeAll(async () => {
  setEnvironment("AWS_ACCESS_KEY_ID", s3AccessKeyId);
  setEnvironment("AWS_SECRET_ACCESS_KEY", s3SecretAccessKey);
  setEnvironment("AWS_SESSION_TOKEN", undefined);
  for (const bucket of Object.values(recoveryBuckets)) {
    await bucketClient.send(new CreateBucketCommand({ Bucket: bucket }));
    createdBuckets.add(bucket);
  }
  const sourceDatabase = await sourcePool.query<{ current_database: string }>(
    "SELECT current_database()",
  );
  expect(sourceDatabase.rows[0]?.current_database).toBe("proofstack_test");
  await seedAuthoritativeState();
  await sourcePool.query(
    `CREATE DATABASE ${quotedIdentifier(restoredDatabaseName)} TEMPLATE template0`,
  );
  const target = new URL(databaseUrl);
  target.pathname = `/${restoredDatabaseName}`;
  restoredDatabaseUrl = target.toString();
  restoredPool = new Pool({
    connectionString: restoredDatabaseUrl,
    max: 4,
    connectionTimeoutMillis: 500,
  });
});

afterAll(async () => {
  try {
    await Promise.all(runtimePools.map((pool) => pool.end()));
    if (restoredPool) {
      for (const roleName of managedRoles) {
        await restoredPool.query(`DROP OWNED BY ${quotedIdentifier(roleName)}`);
      }
      await restoredPool.end();
    }
    for (const roleName of managedRoles) {
      await sourcePool.query(`DROP OWNED BY ${quotedIdentifier(roleName)}`);
      await sourcePool.query(`DROP ROLE IF EXISTS ${quotedIdentifier(roleName)}`);
    }
    await sourcePool.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [restoredDatabaseName],
    );
    await sourcePool.query(`DROP DATABASE IF EXISTS ${quotedIdentifier(restoredDatabaseName)}`);
    await sourcePool.end();
    for (const objectKey of trackedObjectKeys) {
      await Promise.all([
        sourceObjects.delete(objectKey),
        backupObjects.delete(objectKey),
        restoredObjects.delete(objectKey),
      ]);
    }
    sourceObjects.destroy();
    backupObjects.destroy();
    restoredObjects.destroy();
    for (const bucket of createdBuckets) {
      await emptyRecoveryBucket(bucket);
      await bucketClient.send(new DeleteBucketCommand({ Bucket: bucket }));
    }
    bucketClient.destroy();
    await Promise.all(
      temporaryDirectories.map((directory) => rm(directory, { force: true, recursive: true })),
    );
  } finally {
    for (const [name, value] of originalAwsEnvironment) setEnvironment(name, value);
  }
});

describe("coordinated recovery rehearsal", () => {
  it("restores database, ciphertext, and key versions into isolated targets", async () => {
    const directory = await mkdtemp(join(tmpdir(), "proofstack-pg-recovery-"));
    temporaryDirectories.push(directory);
    const dumpPath = join(directory, "database.dump");
    const runner = new DockerPostgresCommandRunner({
      onFailure: ({ stderr }) => {
        process.stderr.write(`PostgreSQL tool diagnostic: ${stderr.trim()}\n`);
      },
    });
    await seedPolicyJobRecoveryFixtures();
    const sourceSnapshot = await authoritativeSnapshot(sourcePool);
    expect(await regressionPublicationIntents(sourcePool)).toEqual(
      expectedRegressionPublicationIntents(),
    );
    const sourceLedger = await inspectVerifiedMigrationLedger(sourcePool);
    const sourceCatalog = new PostgresArtifactCatalogRepository(sourcePool);
    const sourceAvailable = await sourceCatalog.find(scope, availableArtifactId);
    const sourceExpiring = await sourceCatalog.find(scope, expiringArtifactId);
    const sourcePurged = await sourceCatalog.find(scope, purgedArtifactId);
    expect(sourceAvailable?.metadata.state).toBe("available");
    expect(sourceAvailable?.metadata.retention).toEqual({ mode: "retain" });
    expect(sourceExpiring?.metadata.state).toBe("available");
    expect(sourceExpiring?.metadata.retention).toEqual({
      mode: "expire",
      expiresAt: "9999-09-28T12:00:00.000000000000000000000000000001+09:00",
    });
    expect(sourcePurged?.metadata.state).toBe("purged");
    if (!sourceAvailable || !sourceExpiring || !sourcePurged) {
      throw new Error("Recovery artifact catalog fixtures are incomplete");
    }

    const backup = await createPostgresLogicalBackup({
      allowPlaintextLoopback: true,
      connectionString: databaseUrl,
      database: sourcePool,
      dumpExecutable: "pg_dump",
      outputPath: dumpPath,
      runner,
    });
    expect(backup.sizeBytes).toBe((await stat(dumpPath)).size);
    const databaseDump = await readFile(dumpPath);
    const availableObjectRows = await sourcePool.query<{ readonly object_key: string }>(`
      SELECT object_key
      FROM public.proofstack_artifact_catalog
      WHERE state = 'available'
      ORDER BY object_key COLLATE "C"
    `);
    const sourceCiphertexts = new Map<string, Uint8Array>();
    const inventory = [];
    for (const { object_key: objectKey } of availableObjectRows.rows) {
      trackedObjectKeys.add(objectKey);
      const ciphertext = await sourceObjects.get(objectKey);
      if (!ciphertext) throw new Error(`Available recovery ciphertext ${objectKey} is missing`);
      sourceCiphertexts.set(objectKey, ciphertext);
      inventory.push({
        ciphertextSha256: sha256(ciphertext),
        objectKey,
        sizeBytes: ciphertext.byteLength,
      });
    }
    expect(inventory.length).toBeGreaterThan(1);
    const encodedInventory = encodeRecoveryObjectInventory(inventory);
    for (const entry of inventory) {
      const ciphertext = sourceCiphertexts.get(entry.objectKey);
      if (!ciphertext) throw new Error(`Inventory ciphertext ${entry.objectKey} is missing`);
      await expect(backupObjects.putIfAbsent(entry.objectKey, ciphertext)).resolves.toMatchObject({
        created: true,
        receipt: {
          sha256: entry.ciphertextSha256,
          sizeBytes: entry.sizeBytes,
        },
      });
    }
    await expect(sourceObjects.get(sourcePurged.objectKey)).resolves.toBeNull();
    await expect(backupObjects.get(sourcePurged.objectKey)).resolves.toBeNull();

    const keySnapshot = {
      [artifactKeyId]: Uint8Array.from(artifactKeyMaterial),
      [rotatedArtifactKeyId]: Uint8Array.from(rotatedArtifactKeyMaterial),
      [workflowArtifactKeyId]: Uint8Array.from(Buffer.from(workflowArtifactKey, "base64url")),
    };
    const configuration = Buffer.from(
      `${JSON.stringify({
        artifactEncryption: "a256gcm-v1",
        databaseEngine: backup.engineVersion,
        objectProvider: "s3-compatible",
        revision: proofstackRevision(),
      })}\n`,
      "utf8",
    );
    const bucketPolicy = Buffer.from(
      '{"restoreTarget":"empty","serverSidePlaintext":"forbidden"}\n',
      "utf8",
    );
    const manifest = {
      capture: {
        completedAt: "2026-08-28T03:14:00.000Z",
        databaseCapturedAt: "2026-08-28T03:11:00.000Z",
        fencedAt: "2026-08-28T03:10:00.000Z",
        keySnapshotCapturedAt: "2026-08-28T03:13:00.000Z",
        objectSnapshotCapturedAt: "2026-08-28T03:12:00.000Z",
      },
      configurationSha256: sha256(configuration),
      database: {
        dumpFormat: "postgresql-custom",
        engineVersion: backup.engineVersion,
        migrationLedger: sourceLedger,
        reference: "file:database.dump",
        sha256: backup.sha256,
        sizeBytes: backup.sizeBytes,
      },
      deploymentId: "dep_recovery_rehearsal",
      keyProvider: {
        provider: "test-keyring",
        reference: "provider:test-key-snapshot",
        referencedKeyIds: [artifactKeyId, rotatedArtifactKeyId, workflowArtifactKeyId].sort(),
      },
      objectSnapshot: {
        bucketPolicySha256: sha256(bucketPolicy),
        inventoryReference: "file:objects.ndjson",
        inventorySha256: encodedInventory.summary.inventorySha256,
        objectCount: encodedInventory.summary.objectCount,
        provider: "s3-compatible",
        reference: `s3:${recoveryBuckets.backup}`,
        totalCiphertextBytes: encodedInventory.summary.totalCiphertextBytes,
      },
      proofstackRevision: proofstackRevision(),
      recoverySetId: "rec_foundation_two_rehearsal",
      schemaVersion: "0.1",
    };
    await expect(
      restorePostgresLogicalBackup({
        allowPlaintextLoopback: true,
        connectionString: restoredDatabaseUrl,
        database: restoredPool,
        dumpPath,
        restoreExecutable: "pg_restore",
        runner,
      }),
    ).resolves.toEqual(backup);

    await expect(restoredObjects.get(sourceAvailable.objectKey)).resolves.toBeNull();
    for (const entry of inventory) {
      const ciphertext = await backupObjects.get(entry.objectKey);
      if (!ciphertext) throw new Error(`Backup object ${entry.objectKey} is missing`);
      expect({ sha256: sha256(ciphertext), sizeBytes: ciphertext.byteLength }).toEqual({
        sha256: entry.ciphertextSha256,
        sizeBytes: entry.sizeBytes,
      });
      await expect(restoredObjects.putIfAbsent(entry.objectKey, ciphertext)).resolves.toMatchObject(
        {
          created: true,
          receipt: { sha256: entry.ciphertextSha256, sizeBytes: entry.sizeBytes },
        },
      );
    }
    await expect(restoredObjects.get(sourcePurged.objectKey)).resolves.toBeNull();

    await expect(assertMigrationsCurrent(restoredPool)).resolves.toBeUndefined();
    const restoredLedger = await inspectVerifiedMigrationLedger(restoredPool);
    expect(restoredLedger).toEqual(sourceLedger);
    const restoredTraceOrderIndex = await restoredPool.query<{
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
    expect(restoredTraceOrderIndex.rows).toEqual([
      {
        collation_name: "C",
        collation_schema: "pg_catalog",
        ready: true,
        valid: true,
      },
    ]);
    const restoredSnapshot = await authoritativeSnapshot(restoredPool);
    const actualRecovery = snapshotWithoutRecoveryTransitions(restoredSnapshot);
    const expectedRecovery = snapshotWithoutRecoveryTransitions(
      expectedPolicyRecoveredSnapshot(sourceSnapshot, restoredSnapshot),
    );
    expect(actualRecovery.sequences, "All restored identity sequences").toEqual(
      expectedRecovery.sequences,
    );
    expect(Object.keys(actualRecovery.tables)).toEqual(Object.keys(expectedRecovery.tables));
    for (const [table, rows] of Object.entries(expectedRecovery.tables)) {
      expect(actualRecovery.tables[table], `Recovered row count: ${table}`).toHaveLength(
        rows.length,
      );
      for (const [index, row] of rows.entries())
        expect(
          actualRecovery.tables[table]![index],
          `Exact recovered row: ${table}[${index}]`,
        ).toEqual(row);
    }
    const releaseCandidates = requiredReleaseCandidateRecoveryState();
    const restoredReleaseCandidateRepository = new PostgresReleaseCandidateRepository(restoredPool);
    await expect(
      restoredReleaseCandidateRepository.findReleaseCandidate(
        scope,
        releaseCandidates.candidate.candidateVersionId,
      ),
    ).resolves.toEqual(releaseCandidates.candidate);
    await expect(
      restoredReleaseCandidateRepository.findReleaseCandidate(
        scope,
        releaseCandidates.successor.candidateVersionId,
      ),
    ).resolves.toEqual(releaseCandidates.successor);
    await expect(
      restoredReleaseCandidateRepository.publishReleaseCandidate(
        structuredClone(releaseCandidates.successor),
      ),
    ).resolves.toEqual({ candidate: releaseCandidates.successor, created: false });
    const releasePolicies = requiredReleasePolicyRecoveryState();
    const restoredReleasePolicyRepository = new PostgresReleasePolicyRepository(restoredPool);
    await expect(
      restoredReleasePolicyRepository.findReleasePolicy(
        releasePolicies.policy.scope,
        releasePolicies.policy.policyVersionId,
      ),
    ).resolves.toEqual(releasePolicies.policy);
    await expect(
      restoredReleasePolicyRepository.findReleasePolicy(
        releasePolicies.successor.scope,
        releasePolicies.successor.policyVersionId,
      ),
    ).resolves.toEqual(releasePolicies.successor);
    await expect(
      restoredReleasePolicyRepository.findReleasePolicyLifecycleEvent(
        releasePolicies.supersession.scope,
        releasePolicies.supersession.eventId,
      ),
    ).resolves.toEqual(releasePolicies.supersession);
    await expect(
      restoredReleasePolicyRepository.listReleasePolicyLifecycleEvents(
        releasePolicies.policy.scope,
        releasePolicies.policy.policyVersionId,
      ),
    ).resolves.toEqual([releasePolicies.supersession]);
    const policyRowsBeforeRetry = await restoredPool.query<{
      readonly lifecycle_count: string;
      readonly outbox_count: string;
      readonly policy_count: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public.proofstack_release_policies
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS policy_count,
         (SELECT count(*)::text FROM public.proofstack_release_policy_lifecycle_events
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS lifecycle_count,
         (SELECT count(*)::text FROM public.proofstack_outbox
          WHERE tenant_id = $1
            AND aggregate_type IN ('release_policy', 'release_policy_lifecycle')) AS outbox_count`,
      [
        releasePolicies.policy.scope.tenantId,
        releasePolicies.policy.scope.projectId,
        releasePolicies.policy.scope.environmentId,
      ],
    );
    await expect(
      restoredReleasePolicyRepository.publishReleasePolicy(
        structuredClone(releasePolicies.successor),
      ),
    ).resolves.toEqual({ created: false, policy: releasePolicies.successor });
    await expect(
      restoredReleasePolicyRepository.publishReleasePolicyLifecycleEvent(
        structuredClone(releasePolicies.supersession),
      ),
    ).resolves.toEqual({ created: false, event: releasePolicies.supersession });
    const policyRowsAfterRetry = await restoredPool.query<{
      readonly lifecycle_count: string;
      readonly outbox_count: string;
      readonly policy_count: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public.proofstack_release_policies
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS policy_count,
         (SELECT count(*)::text FROM public.proofstack_release_policy_lifecycle_events
          WHERE tenant_id = $1 AND project_id = $2 AND environment_id = $3) AS lifecycle_count,
         (SELECT count(*)::text FROM public.proofstack_outbox
          WHERE tenant_id = $1
            AND aggregate_type IN ('release_policy', 'release_policy_lifecycle')) AS outbox_count`,
      [
        releasePolicies.policy.scope.tenantId,
        releasePolicies.policy.scope.projectId,
        releasePolicies.policy.scope.environmentId,
      ],
    );
    expect(policyRowsAfterRetry.rows).toEqual(policyRowsBeforeRetry.rows);
    const selections = new PostgresReleasePolicySelectionRepository(restoredPool);
    expect(
      await selections.findReleasePolicySelection(
        scope,
        selectionRecovery.original.selectionVersionId,
      ),
    ).toEqual(selectionRecovery.original);
    expect(
      await selections.findReleasePolicySelectionLifecycleEvent(
        scope,
        selectionRecovery.event.eventId,
      ),
    ).toEqual(selectionRecovery.event);
    expect(
      await selections.readReleasePolicySelectionTarget(
        scope,
        {
          installationId: selectionRecovery.original.installationId,
          gateTargetId: selectionRecovery.original.gateTargetId,
        },
        new ReleaseDecisionVerificationBudget({
          maxAcquisitionRecords: 100000,
          maxAcquisitionRecordBytes: 64 * 1024 * 1024,
          maxApprovalRecords: 4096,
        }),
      ),
    ).toEqual({
      root: selectionRecovery.original,
      records: [selectionRecovery.original, selectionRecovery.successor],
      lifecycle: [selectionRecovery.event],
    });
    await expect(
      selections.publishReleasePolicySelection(structuredClone(selectionRecovery.successor)),
    ).resolves.toEqual({ created: false, selection: selectionRecovery.successor });
    await expect(
      selections.publishReleasePolicySelectionLifecycleEvent(
        structuredClone(selectionRecovery.event),
      ),
    ).resolves.toEqual({ created: false, event: selectionRecovery.event });
    const reviewers = new PostgresReleaseReviewerAuthorityRepository(restoredPool);
    expect(
      await reviewers.readReleaseReviewerAuthorityTarget(
        scope,
        {
          installationId: reviewerRecovery.original.installationId,
          gateTargetId: reviewerRecovery.original.gateTargetId,
          reviewerPrincipalId: reviewerRecovery.original.reviewerPrincipalId,
        },
        new ReleaseDecisionVerificationBudget({
          maxAcquisitionRecords: 100000,
          maxAcquisitionRecordBytes: 64 * 1024 * 1024,
          maxApprovalRecords: 4096,
        }),
      ),
    ).toEqual({
      root: reviewerRecovery.original,
      records: [reviewerRecovery.original, reviewerRecovery.successor],
      lifecycle: [reviewerRecovery.event],
    });
    await expect(
      reviewers.publishReleaseReviewerAuthority(structuredClone(reviewerRecovery.successor)),
    ).resolves.toEqual({ created: false, authority: reviewerRecovery.successor });
    await expect(
      reviewers.publishReleaseReviewerAuthorityLifecycleEvent(
        structuredClone(reviewerRecovery.event),
      ),
    ).resolves.toEqual({ created: false, event: reviewerRecovery.event });
    const approvals = new PostgresReleaseApprovalRepository(restoredPool);
    const approvalMeter = () =>
      new ReleaseDecisionVerificationBudget({
        maxAcquisitionRecords: 100000,
        maxAcquisitionRecordBytes: 64 * 1024 * 1024,
        maxApprovalRecords: 4096,
      });
    expect(
      await approvals.readReleaseApprovalSubject(
        scope,
        "normal_approval",
        approvalRecovery.original.subject,
        approvalMeter(),
      ),
    ).toEqual({
      records: [approvalRecovery.original, approvalRecovery.successor],
      revocations: [],
    });
    expect(
      await approvals.readReleaseApprovalSubject(
        scope,
        "rule_exception",
        approvalRecovery.exception.subject,
        approvalMeter(),
      ),
    ).toEqual({
      records: [approvalRecovery.exception],
      revocations: [approvalRecovery.revocation],
    });
    const reloginRetry = approvalVersion(approvalRecovery.exception, {
      reviewer: {
        ...approvalRecovery.exception.reviewer,
        credentialId: "session_recovery_relogin",
        requestId: "recovery_retry",
      },
      recordedAt: "2026-10-15T10:15:00.000001Z",
    });
    await expect(approvals.publishReleaseApproval(reloginRetry)).resolves.toEqual({
      created: false,
      approval: approvalRecovery.exception,
    });
    await expect(
      approvals.publishReleaseApprovalRevocation({
        ...approvalRecovery.revocation,
        occurredAt: "2026-10-15T10:25:00.000001Z",
      }),
    ).resolves.toEqual({ created: false, event: approvalRecovery.revocation });
    const inputs = new PostgresReleaseDecisionInputRepository(restoredPool);
    expect(await readDecisionInputReservationReceipts(restoredPool)).toEqual(
      decisionInputReservationReceipts,
    );
    const reservationClient = await restoredPool.connect();
    try {
      await reservationClient.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await reservationClient.query(
        "SELECT set_config('proofstack.tenant_id',$1,true),set_config('proofstack.project_id',$2,true),set_config('proofstack.environment_id',$3,true)",
        [scope.tenantId, scope.projectId, scope.environmentId],
      );
      const observed = await readPostgresReleaseDecisionReservationsOnClient(
        reservationClient,
        scope,
        {
          decisionInputRequestId: decisionInputRecovery.request.decisionInputRequestId,
          definitionSha256: decisionInputRecovery.request.definitionSha256,
        },
        new ReleaseDecisionVerificationBudget(decisionInputRecovery.request.verificationLimits),
      );
      expect(observed?.state).toBe("reservations_observed");
      expect(observed?.graph).toEqual(decisionInputRecovery);
      expect(observed?.reservations.map((r) => [r.reservedAt, r.reservedAtKey])).toEqual(
        (decisionInputReservationReceipts as Record<string, unknown>[]).map((r) => [
          r["reserved_at_lexical"],
          r["reserved_at_key"],
        ]),
      );
    } finally {
      await reservationClient.query("ROLLBACK");
      reservationClient.release();
    }
    expect(
      await inputs.findReleaseDecisionInput(
        scope,
        decisionInputRecovery.request.decisionInputRequestId,
        new ReleaseDecisionVerificationBudget({
          maxAcquisitionRecords: 100000,
          maxAcquisitionRecordBytes: 64 * 1024 * 1024,
          maxApprovalRecords: 0,
        }),
      ),
    ).toEqual(decisionInputRecovery);
    await expect(
      withExactScopeTransaction(restoredPool, scope, (client) =>
        readPostgresHistoricalReleaseDecisionOnClient(
          client,
          scope,
          decisionHistoryRecovery.reference,
          new ReleaseDecisionVerificationBudget(decisionInputRecovery.request.verificationLimits),
        ),
      ),
    ).resolves.toEqual(decisionHistoryRecovery.record);
    const inputRetry = decisionInputVersion(decisionInputRecovery.request, {
      publisher: {
        ...decisionInputRecovery.request.publisher,
        credentialId: "session_recovery_input_retry",
        requestId: "recovery_input_retry",
      },
      createdAt: "2026-10-15T12:15:00.000000000000000001Z",
      expiresAt: "2026-10-15T12:25:00.000000000000000001Z",
    });
    await expect(
      inputs.publishReleaseDecisionInput({ ...decisionInputRecovery, request: inputRetry }),
    ).resolves.toEqual({ created: false, graph: decisionInputRecovery });
    const serviceProvider = new PostgresReleaseServiceCredentialRepository(restoredPool);
    for (const [index, credentialId] of serviceRecoveryIds.entries()) {
      const observed = await withExactScopeTransaction(restoredPool, scope, (client) =>
        readPostgresReleaseServiceCredentialOnClient(
          client,
          scope,
          credentialId,
          new ReleaseDecisionVerificationBudget({
            maxAcquisitionRecords: 1000,
            maxAcquisitionRecordBytes: 1024 * 1024,
            maxApprovalRecords: 0,
          }),
        ),
      );
      expect(observed).toEqual(serviceRecoveryStates[index]);
      const token = serviceRecoveryTokens[index];
      if (!token) throw new Error("Missing restored service fixture");
      const result = new ServiceTokenAuthenticator(serviceProvider).authenticate(
        token.value,
        "service_recovery_after_restore",
      );
      if (index === 0)
        await expect(result).resolves.toMatchObject({
          principalType: "service",
          principalId: "principal_recovery_service_publisher",
          capabilities: ["release:decision:publish"],
        });
      else await expect(result).rejects.toBeInstanceOf(InvalidServiceTokenError);
    }
    const replayRecovery = requiredReplayRecoveryState();
    const restoredRecoveryEpoch = await restoredPool.query<{
      readonly advanced_at_lexical: string;
      readonly recovery_epoch: string;
    }>(`
      SELECT recovery_epoch::text, advanced_at_lexical
      FROM public.proofstack_recovery_state
      WHERE singleton = true
    `);
    expect(restoredRecoveryEpoch.rows).toEqual([
      {
        advanced_at_lexical: expect.stringMatching(/Z$/u),
        recovery_epoch: String(replayRecovery.sourceFence.recoveryEpoch + 1),
      },
    ]);
    const restoredRecoveryEvents = await restoredPool.query<{
      readonly event: unknown;
      readonly invalidated_at_lexical: string;
      readonly job_id: string;
      readonly previous_lease: unknown;
      readonly previous_recovery_epoch: string;
      readonly previous_state_version: string;
      readonly previous_status: string;
      readonly recovery_epoch: string;
    }>(
      `SELECT job_id, recovery_epoch::text, previous_recovery_epoch::text,
         previous_state_version::text, previous_status, previous_lease,
         invalidated_at_lexical, event
       FROM public.proofstack_replay_recovery_events
       WHERE tenant_id = $1 AND job_id = ANY($2::text[])
       ORDER BY job_id COLLATE "C"`,
      [scope.tenantId, [replayRecovery.runningJobId, replayRecovery.queuedJobId]],
    );
    expect(restoredRecoveryEvents.rows).toHaveLength(2);
    const runningRecoveryEvent = restoredRecoveryEvents.rows.find(
      ({ job_id: jobId }) => jobId === replayRecovery.runningJobId,
    );
    const queuedRecoveryEvent = restoredRecoveryEvents.rows.find(
      ({ job_id: jobId }) => jobId === replayRecovery.queuedJobId,
    );
    expect(runningRecoveryEvent).toMatchObject({
      job_id: replayRecovery.runningJobId,
      previous_lease: replayRecovery.sourceJob.currentLease,
      previous_recovery_epoch: String(replayRecovery.sourceFence.recoveryEpoch),
      previous_state_version: String(replayRecovery.sourceJob.stateVersion),
      previous_status: "running",
      recovery_epoch: String(replayRecovery.sourceFence.recoveryEpoch + 1),
    });
    expect(queuedRecoveryEvent).toMatchObject({
      job_id: replayRecovery.queuedJobId,
      previous_lease: null,
      previous_recovery_epoch: String(replayRecovery.sourceFence.recoveryEpoch),
      previous_state_version: "1",
      previous_status: "queued",
      recovery_epoch: String(replayRecovery.sourceFence.recoveryEpoch + 1),
    });
    const sourceLease = replayRecovery.sourceJob.currentLease;
    if (!sourceLease || !runningRecoveryEvent) {
      throw new Error("Restored replay recovery event is incomplete");
    }
    expect(Date.parse(sourceLease.expiresAt)).toBeGreaterThan(
      Date.parse(runningRecoveryEvent.invalidated_at_lexical),
    );
    expect(runningRecoveryEvent.event).toMatchObject({
      invalidatedAt: runningRecoveryEvent.invalidated_at_lexical,
      jobId: replayRecovery.runningJobId,
      previousLease: sourceLease,
      previousRecoveryEpoch: replayRecovery.sourceFence.recoveryEpoch,
      previousStateVersion: replayRecovery.sourceJob.stateVersion,
      previousStatus: "running",
      recoveryEpoch: replayRecovery.sourceFence.recoveryEpoch + 1,
      scope,
    });
    const restoredRecoveryJobs = await restoredPool.query<{ readonly job: unknown }>(
      `SELECT job
       FROM public.proofstack_replay_jobs
       WHERE tenant_id = $1 AND job_id = ANY($2::text[])
       ORDER BY job_id COLLATE "C"`,
      [scope.tenantId, [replayRecovery.runningJobId, replayRecovery.queuedJobId]],
    );
    const restoredRunningJob = ReplayJobSchema.parse(restoredRecoveryJobs.rows[0]?.job);
    const restoredQueuedJob = ReplayJobSchema.parse(restoredRecoveryJobs.rows[1]?.job);
    expect(restoredRunningJob).toMatchObject({
      jobId: replayRecovery.runningJobId,
      recoveryEpoch: replayRecovery.sourceFence.recoveryEpoch,
      stateVersion: replayRecovery.sourceJob.stateVersion + 1,
      status: "running",
    });
    expect(restoredRunningJob.currentLease?.expiresAt).toBe(
      runningRecoveryEvent.invalidated_at_lexical,
    );
    expect(restoredQueuedJob).toMatchObject({
      jobId: replayRecovery.queuedJobId,
      recoveryEpoch: replayRecovery.sourceFence.recoveryEpoch + 1,
      stateVersion: 2,
      status: "queued",
    });
    await expect(
      withRecoveryTenantTransactionOn(restoredPool, (client) =>
        client.query(
          `SELECT public.proofstack_heartbeat_replay_job(
            $1, $2, $3, $4, $5, $6, $7, $8, $9
          )`,
          [
            scope.projectId,
            scope.environmentId,
            replayRecovery.sourceFence.jobId,
            replayRecovery.sourceFence.attemptId,
            replayRecovery.sourceFence.leaseId,
            replayRecovery.sourceFence.workerId,
            replayRecovery.sourceFence.fencingToken,
            replayRecovery.sourceFence.recoveryEpoch,
            1_000,
          ],
        ),
      ),
    ).rejects.toMatchObject({ code: "55000" });
    await expect(regressionPublicationIntents(restoredPool)).resolves.toEqual(
      expectedRegressionPublicationIntents(),
    );
    const restoredCatalog = new PostgresArtifactCatalogRepository(restoredPool);
    const restoredKeyIds = [
      ...(await restoredCatalog.listKeyReferences(scope)),
      ...(await restoredCatalog.listKeyReferences(workflowScope)),
    ]
      .map(({ keyId }) => keyId)
      .filter((keyId, index, keyIds) => keyIds.indexOf(keyId) === index)
      .sort();
    expect(
      verifyRecoverySet({
        configuration,
        databaseDump,
        databaseEngineVersion: backup.engineVersion,
        inventory,
        manifest,
        migrationLedger: restoredLedger,
        referencedKeyIds: restoredKeyIds,
      }),
    ).toEqual({
      databaseBytes: databaseDump.byteLength,
      keyCount: 3,
      migrationCount: sourceLedger.length,
      objectCount: inventory.length,
      recoverySetId: "rec_foundation_two_rehearsal",
      totalCiphertextBytes: encodedInventory.summary.totalCiphertextBytes,
    });

    const migrations = await loadBundledMigrations();
    await expect(
      assertMigrationsCurrent(restoredPool, migrations.slice(0, -1)),
    ).rejects.toBeInstanceOf(MigrationIntegrityError);

    const restoredWorkflowRoles = workflowRuntimeRoleOptions("restored");
    await provisionRuntimeRoles(restoredPool, restoredWorkflowRoles);
    await exerciseAuthenticatedInstallerRecovery(
      restoredPool,
      restoredDatabaseUrl,
      restoredWorkflowRoles.releaseAuthority,
      true,
    );
    await exerciseAuthenticatedReviewerRecovery(
      restoredPool,
      restoredDatabaseUrl,
      restoredWorkflowRoles.reviewerAuthority,
      true,
    );
    const restoredWorkflowRuntime = await createWorkflowRuntime(
      restoredDatabaseUrl,
      restoredWorkflowRoles,
      recoveryBuckets.restored,
      "restored",
    );
    try {
      await Promise.all([
        restoredWorkflowRuntime.evaluationWorker.checkReadiness(),
        restoredWorkflowRuntime.modelWorker.checkReadiness(),
      ]);
      await verifyWorkflowReadBack(requiredWorkflowRecoverySummary(), restoredWorkflowRuntime);
    } finally {
      await restoredWorkflowRuntime.close();
    }

    const roles = runtimeRoleOptions();
    await provisionRuntimeRoles(restoredPool, roles);
    await verifyRestoredPolicyRuntimeAuthority(roles);
    await verifyRestoredOperationalPolicyJobs(roles);
    const restoredPublicFunctionPrivileges = await restoredPool.query<{ readonly count: number }>(`
      SELECT count(*)::integer AS count
      FROM pg_proc AS procedure
      JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
      WHERE namespace.nspname = 'public'
        AND procedure.proname LIKE 'proofstack_%'
        AND EXISTS (
          SELECT 1
          FROM aclexplode(
            COALESCE(
              procedure.proacl,
              acldefault('f', procedure.proowner)
            )
          ) AS privilege
          WHERE privilege.grantee = 0
            AND privilege.privilege_type = 'EXECUTE'
        )
    `);
    expect(restoredPublicFunctionPrivileges.rows).toEqual([{ count: 0 }]);
    const timestampGuardPrivileges = await restoredPool.query<{ readonly permitted: boolean }>(
      `SELECT has_function_privilege(role_name, 'public.proofstack_guard_artifact_timestamp_integrity()', 'EXECUTE') AS permitted FROM unnest($1::text[]) AS runtime_role(role_name)`,
      [Object.values(roles).map(({ name }) => name)],
    );
    expect(timestampGuardPrivileges.rows).toEqual(
      Object.values(roles).map(() => ({ permitted: false })),
    );
    const restoredRegressionHelperPrivileges = await restoredPool.query<{
      readonly regression_execute: boolean;
      readonly role_name: string;
    }>(
      `
        SELECT
          role_name,
          has_function_privilege(
            role_name,
            'public.proofstack_regression_publication_intent_status(text, text, text, text, text, jsonb, timestamptz)',
            'EXECUTE'
          ) AS regression_execute
        FROM unnest($1::text[]) AS runtime_role(role_name)
        ORDER BY role_name COLLATE "C"
      `,
      [Object.values(roles).map(({ name }) => name)],
    );
    expect(restoredRegressionHelperPrivileges.rows).toEqual(
      Object.entries(roles)
        .map(([kind, { name }]) => ({
          regression_execute: kind === "api" || kind === "policyEvaluator",
          role_name: name,
        }))
        .sort((left, right) =>
          Buffer.compare(Buffer.from(left.role_name, "utf8"), Buffer.from(right.role_name, "utf8")),
        ),
    );
    const replayWorkerUrl = new URL(restoredDatabaseUrl);
    replayWorkerUrl.username = roles.replayWorker.name;
    replayWorkerUrl.password = roles.replayWorker.password;
    const replayWorkerPool = new Pool({ connectionString: replayWorkerUrl.toString(), max: 2 });
    runtimePools.push(replayWorkerPool);
    const reclaimedReplay = await withRecoveryTenantTransactionOn(replayWorkerPool, (client) =>
      client.query<{
        readonly attempt: unknown;
        readonly claimed: boolean;
        readonly job: unknown;
        readonly reason: string | null;
        readonly worker_fence: unknown;
      }>(
        `SELECT * FROM public.proofstack_claim_replay_job(
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
          )`,
        [
          scope.projectId,
          scope.environmentId,
          replayRecovery.runningJobId,
          "att_recovery_active_restored",
          "lease_recovery_active_restored",
          "worker_recovery_restored",
          "proofstack.replay-worker",
          "1.0.0",
          "e".repeat(64),
          1_000,
        ],
      ),
    );
    expect(reclaimedReplay.rows[0]).toMatchObject({ claimed: true, reason: null });
    const reclaimedReplayJob = ReplayJobSchema.parse(reclaimedReplay.rows[0]?.job);
    const reclaimedReplayFence = ReplayWorkerMutationFenceSchema.parse(
      reclaimedReplay.rows[0]?.worker_fence,
    );
    expect(reclaimedReplayJob).toMatchObject({
      jobId: replayRecovery.runningJobId,
      lastFencingToken: replayRecovery.sourceFence.fencingToken + 1,
      recoveryEpoch: replayRecovery.sourceFence.recoveryEpoch + 1,
      stateVersion: replayRecovery.sourceJob.stateVersion + 2,
      status: "running",
    });
    expect(reclaimedReplayFence).toMatchObject({
      fencingToken: replayRecovery.sourceFence.fencingToken + 1,
      recoveryEpoch: replayRecovery.sourceFence.recoveryEpoch + 1,
    });
    await expect(
      withRecoveryTenantTransactionOn(replayWorkerPool, (client) =>
        client.query(
          `SELECT public.proofstack_heartbeat_replay_job(
            $1, $2, $3, $4, $5, $6, $7, $8, $9
          )`,
          [
            scope.projectId,
            scope.environmentId,
            replayRecovery.sourceFence.jobId,
            replayRecovery.sourceFence.attemptId,
            replayRecovery.sourceFence.leaseId,
            replayRecovery.sourceFence.workerId,
            replayRecovery.sourceFence.fencingToken,
            replayRecovery.sourceFence.recoveryEpoch,
            1_000,
          ],
        ),
      ),
    ).rejects.toMatchObject({ code: "55000" });
    const expiredSourceAttempt = await restoredPool.query<{
      readonly attempt: unknown;
      readonly event_types: string[];
    }>(
      `SELECT attempt.attempt,
         array_agg(event.event_type ORDER BY event.transition_sequence) AS event_types
       FROM public.proofstack_replay_attempts AS attempt
       JOIN public.proofstack_replay_attempt_events AS event
         ON event.tenant_id = attempt.tenant_id AND event.attempt_id = attempt.attempt_id
       WHERE attempt.tenant_id = $1 AND attempt.attempt_id = $2
       GROUP BY attempt.attempt`,
      [scope.tenantId, replayRecovery.sourceFence.attemptId],
    );
    expect(expiredSourceAttempt.rows).toEqual([
      {
        attempt: expect.objectContaining({
          error: expect.objectContaining({ code: "lease_expired" }),
          retryDisposition: "retry_scheduled",
          status: "lease_expired",
        }),
        event_types: ["attempt_claimed", "attempt_closed"],
      },
    ]);
    const runtimeUrl = new URL(restoredDatabaseUrl);
    runtimeUrl.username = roles.api.name;
    runtimeUrl.password = roles.api.password;
    const runtimePool = new Pool({ connectionString: runtimeUrl.toString(), max: 2 });
    runtimePools.push(runtimePool);
    const restoredArtifactWriterCatalog = new PostgresArtifactCatalogRepository(runtimePool);
    const artifactUrl = new URL(restoredDatabaseUrl);
    artifactUrl.username = roles.artifact.name;
    artifactUrl.password = roles.artifact.password;
    const artifactPool = new Pool({ connectionString: artifactUrl.toString(), max: 2 });
    runtimePools.push(artifactPool);
    const restoredArtifactCatalog = new PostgresArtifactCatalogRepository(artifactPool);
    const restoredArtifactReader = new ReadArtifact({
      catalog: restoredArtifactCatalog,
      encryption: new ArtifactCipher(
        new LocalArtifactKeyring({
          activeKeyId: artifactKeyId,
          keys: keySnapshot,
        }),
      ),
      objects: restoredObjects,
    });
    const restoredArtifact = await restoredArtifactReader.execute({
      artifactId: availableArtifactId,
      environmentId: scope.environmentId,
      principal: artifactPrincipal(),
      projectId: scope.projectId,
    });
    expect(Buffer.from(restoredArtifact.content)).toEqual(availableArtifactContent);
    expect(restoredArtifact.metadata.state).toBe("available");
    expect(restoredArtifact.metadata).toEqual(sourceAvailable.metadata);
    const restoredExpiringArtifact = await restoredArtifactReader.execute({
      artifactId: expiringArtifactId,
      environmentId: scope.environmentId,
      principal: artifactPrincipal(),
      projectId: scope.projectId,
    });
    expect(Buffer.from(restoredExpiringArtifact.content)).toEqual(expiringArtifactContent);
    expect(restoredExpiringArtifact.metadata.state).toBe("available");
    expect(restoredExpiringArtifact.metadata).toEqual(sourceExpiring.metadata);
    await expect(
      restoredArtifactReader.execute({
        artifactId: availableArtifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal("ten_recovery_other"),
        projectId: scope.projectId,
      }),
    ).rejects.toBeInstanceOf(ArtifactNotFoundError);
    await expect(
      restoredArtifactReader.execute({
        artifactId: purgedArtifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      }),
    ).rejects.toBeInstanceOf(ArtifactUnavailableError);
    await expect(
      artifactPool.query("SELECT count(*)::integer AS count FROM proofstack_artifact_catalog"),
    ).resolves.toMatchObject({ rows: [{ count: 0 }] });

    const expectedRegression = requiredRegressionCatalogState();
    const restoredRegression = new PostgresRegressionVersionRepository(runtimePool);
    const expectedRecorded = requiredRecordedRecoveryState();
    const restoredAvailableCapture = await restoredRegression.findRecordedInteractionFixtureContent(
      scope,
      expectedRecorded.availableVersion.fixtureVersionId,
    );
    expect(restoredAvailableCapture).toMatchObject({
      contentAvailability: "available",
      revocation: null,
      version: expectedRecorded.availableVersion,
    });
    expect(
      new Set(
        expectedRecorded.availableVersion.interactionCapture.artifacts.map(
          ({ contentReference }) => contentReference.classification,
        ),
      ),
    ).toEqual(new Set(["internal", "confidential", "restricted"]));
    for (const binding of expectedRecorded.availableVersion.interactionCapture.artifacts) {
      const restored = await restoredArtifactReader.execute({
        artifactId: binding.contentReference.artifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      });
      expect(Buffer.from(restored.content)).toEqual(
        expectedRecorded.availableContent.get(binding.contentReference.artifactId),
      );
    }

    const restoredRevokedCapture = await restoredRegression.findRecordedInteractionFixtureContent(
      scope,
      expectedRecorded.revokedVersion.fixtureVersionId,
    );
    expect(restoredRevokedCapture).toMatchObject({
      contentAvailability: "revoked",
      tombstones: {
        length: expectedRecorded.revokedVersion.interactionCapture.artifacts.length,
      },
      version: expectedRecorded.revokedVersion,
    });
    const restoredRevokedStates: string[] = [];
    const restoredPurger = new PurgeArtifact({
      catalog: restoredArtifactCatalog,
      clock: { now: () => new Date("2026-08-28T03:13:00.000Z") },
      identities: new SecureArtifactIdentityGenerator(),
      objects: restoredObjects,
    });
    for (const binding of expectedRecorded.revokedVersion.interactionCapture.artifacts) {
      const entry = await restoredArtifactCatalog.find(scope, binding.contentReference.artifactId);
      if (!entry) throw new Error("Restored revoked artifact catalog entry is missing");
      restoredRevokedStates.push(entry.metadata.state);
      await expect(
        restoredArtifactReader.execute({
          artifactId: binding.contentReference.artifactId,
          environmentId: scope.environmentId,
          principal: artifactPrincipal(),
          projectId: scope.projectId,
        }),
      ).rejects.toBeInstanceOf(ArtifactUnavailableError);
      if (entry.metadata.state === "tombstoned") {
        await restoredPurger.execute({
          artifactId: binding.contentReference.artifactId,
          environmentId: scope.environmentId,
          principal: artifactPrincipal(),
          projectId: scope.projectId,
        });
      }
      await expect(
        restoredArtifactCatalog.findPurgeReceipt(scope, binding.contentReference.artifactId),
      ).resolves.toMatchObject({ artifactId: binding.contentReference.artifactId });
    }
    expect(new Set(restoredRevokedStates)).toEqual(new Set(["purged", "tombstoned"]));
    await expect(
      restoredRegression.findRecordedInteractionFixtureContent(
        scope,
        expectedRecorded.revokedVersion.fixtureVersionId,
      ),
    ).resolves.toMatchObject({ contentAvailability: "revoked" });

    const readerMissingRotatedKey = new ReadArtifact({
      catalog: restoredArtifactCatalog,
      encryption: new ArtifactCipher(
        new LocalArtifactKeyring({
          activeKeyId: artifactKeyId,
          keys: { [artifactKeyId]: artifactKeyMaterial },
        }),
      ),
      objects: restoredObjects,
    });
    const rotatedKeyBinding = expectedRecorded.availableVersion.interactionCapture.artifacts[1];
    if (!rotatedKeyBinding) throw new Error("Available recovery fixture has no rotated-key entry");
    await expect(
      readerMissingRotatedKey.execute({
        artifactId: rotatedKeyBinding.contentReference.artifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      }),
    ).rejects.toBeInstanceOf(ArtifactProtectionError);

    const missingObjectBinding = expectedRecorded.availableVersion.interactionCapture.artifacts[0];
    if (!missingObjectBinding) throw new Error("Available recovery fixture is empty");
    const missingObjectEntry = await restoredArtifactCatalog.find(
      scope,
      missingObjectBinding.contentReference.artifactId,
    );
    if (!missingObjectEntry) throw new Error("Available recovery artifact entry is missing");
    await restoredObjects.delete(missingObjectEntry.objectKey);
    await expect(
      restoredArtifactReader.execute({
        artifactId: missingObjectBinding.contentReference.artifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      }),
    ).rejects.toBeInstanceOf(ArtifactObjectMissingError);

    await expect(
      restoredRegression.findFixtureVersion(
        scope,
        expectedRegression.fixtureChild.fixtureVersionId,
      ),
    ).resolves.toEqual(expectedRegression.fixtureChild);
    await expect(
      restoredRegression.findDatasetVersion(
        scope,
        expectedRegression.datasetChild.datasetVersionId,
      ),
    ).resolves.toEqual(expectedRegression.datasetChild);
    expect(expectedRegression.fixtureChild.source.eventIds).toEqual([
      "evt_recovery_snapshot_started",
      "evt_recovery_snapshot_first",
      "evt_recovery_snapshot_middle",
      "evt_recovery_snapshot_late",
    ]);
    expect(expectedRegression.datasetChild.fixtureVersions).toEqual([
      {
        definitionSha256: expectedRegression.fixtureChild.definitionSha256,
        fixtureId: expectedRegression.fixtureChild.fixtureId,
        fixtureVersionId: expectedRegression.fixtureChild.fixtureVersionId,
      },
      {
        definitionSha256: expectedRegression.secondFixtureRoot.definitionSha256,
        fixtureId: expectedRegression.secondFixtureRoot.fixtureId,
        fixtureVersionId: expectedRegression.secondFixtureRoot.fixtureVersionId,
      },
    ]);

    for (const hiddenScope of [
      { ...scope, projectId: "prj_recovery_other" },
      { ...scope, environmentId: "env_recovery_other" },
      { ...scope, tenantId: "ten_recovery_other" },
    ]) {
      await expect(
        restoredRegression.findFixtureVersion(
          hiddenScope,
          expectedRegression.fixtureChild.fixtureVersionId,
        ),
      ).resolves.toBeNull();
      await expect(
        restoredRegression.findDatasetVersion(
          hiddenScope,
          expectedRegression.datasetChild.datasetVersionId,
        ),
      ).resolves.toBeNull();
    }
    await expect(
      runtimePool.query(
        "SELECT count(*)::integer AS count FROM proofstack_regression_fixture_versions",
      ),
    ).resolves.toMatchObject({ rows: [{ count: 0 }] });
    await expect(
      runtimePool.query(
        "SELECT count(*)::integer AS count FROM proofstack_regression_dataset_versions",
      ),
    ).resolves.toMatchObject({ rows: [{ count: 0 }] });

    const evidenceRepository = new PostgresEvidenceRepository(runtimePool);
    await expect(
      evidenceRepository.listByTrace(scope, traceId, { limit: 10 }),
    ).resolves.toMatchObject({
      events: [
        { evidence: { eventId: "evt_recovery_snapshot_started" } },
        { evidence: { eventId: "evt_recovery_snapshot_first" } },
        { evidence: { eventId: "evt_recovery_snapshot_middle" } },
        { evidence: { eventId: "evt_recovery_snapshot_late" } },
      ],
    });
    await expect(
      evidenceRepository.listByTrace({ ...scope, tenantId: "ten_recovery_other" }, traceId, {
        limit: 10,
      }),
    ).resolves.toEqual({ cursorFound: true, events: [], hasMore: false });
    await expect(
      runtimePool.query("SELECT count(*)::integer AS count FROM proofstack_evidence_events"),
    ).resolves.toMatchObject({ rows: [{ count: 0 }] });
    await evidenceRepository.append([evidence("evt_recovery_after_restore", "90f067aa0ba902b7")]);
    await expect(
      evidenceRepository.listByTrace(scope, traceId, { limit: 10 }),
    ).resolves.toMatchObject({
      events: [
        { evidence: { eventId: "evt_recovery_snapshot_started" } },
        { evidence: { eventId: "evt_recovery_snapshot_first" } },
        { evidence: { eventId: "evt_recovery_snapshot_middle" } },
        { evidence: { eventId: "evt_recovery_after_restore" } },
        { evidence: { eventId: "evt_recovery_snapshot_late" } },
      ],
    });

    const restoredFixtureAfterWrite = await new PublishRegressionFixtureVersion({
      clock: regressionClock("2026-08-28T03:09:00.000Z"),
      evidenceRepository,
      versionRepository: restoredRegression,
    }).execute({
      environmentId: scope.environmentId,
      fixtureId: expectedRegression.fixtureChild.fixtureId,
      principal: regressionPrincipal(),
      projectId: scope.projectId,
      request: {
        fixtureVersionId: "fixv_recovery_primary_003",
        name: "Recovery primary fixture after restore",
        predecessorVersionId: expectedRegression.fixtureChild.fixtureVersionId,
        source: { kind: "trace_snapshot", traceId },
      },
    });
    expect(restoredFixtureAfterWrite.version.source.eventIds).toEqual([
      "evt_recovery_snapshot_started",
      "evt_recovery_snapshot_first",
      "evt_recovery_snapshot_middle",
      "evt_recovery_after_restore",
      "evt_recovery_snapshot_late",
    ]);
    await expect(
      restoredRegression.findFixtureVersion(
        scope,
        restoredFixtureAfterWrite.version.fixtureVersionId,
      ),
    ).resolves.toEqual(restoredFixtureAfterWrite.version);

    const restoredArtifactCipher = new ArtifactCipher(
      new LocalArtifactKeyring({
        activeKeyId: artifactKeyId,
        keys: keySnapshot,
      }),
    );
    const restoredArtifactReserve = new ReserveArtifact({
      catalog: restoredArtifactWriterCatalog,
      clock: { now: () => new Date("2026-08-28T03:10:00.000Z") },
      encryption: restoredArtifactCipher,
      identities: new SecureArtifactIdentityGenerator(),
    });
    const restoredArtifactUpload = new UploadArtifact({
      catalog: restoredArtifactWriterCatalog,
      clock: { now: () => new Date("2026-08-28T03:10:01.000Z") },
      encryption: restoredArtifactCipher,
      inspection: new StrictArtifactContentInspector(),
      objects: restoredObjects,
    });
    for (const binding of expectedRecorded.afterRestoreManifest.artifacts) {
      const content = expectedRecorded.afterRestoreContent.get(binding.contentReference.artifactId);
      if (!content) throw new Error("Post-restore capture content is missing");
      await expect(
        restoredArtifactReserve.execute({
          environmentId: scope.environmentId,
          principal: artifactPrincipal(),
          projectId: scope.projectId,
          request: {
            artifactId: binding.contentReference.artifactId,
            classification: binding.contentReference.classification,
            mediaType: binding.contentReference.mediaType,
            redaction: binding.redaction,
            retention: binding.retention,
            sha256: binding.contentReference.sha256,
            sizeBytes: binding.contentReference.sizeBytes,
          },
        }),
      ).resolves.toMatchObject({ created: true });
      const entry = await restoredArtifactWriterCatalog.find(
        scope,
        binding.contentReference.artifactId,
      );
      if (!entry) throw new Error("Post-restore artifact reservation is missing");
      trackedObjectKeys.add(entry.objectKey);
      await restoredArtifactUpload.execute({
        artifactId: binding.contentReference.artifactId,
        content,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      });
      const restoredContent = await restoredArtifactReader.execute({
        artifactId: binding.contentReference.artifactId,
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
      });
      expect(Buffer.from(restoredContent.content)).toEqual(Buffer.from(content));
      expect(restoredContent.metadata.state).toBe("available");
    }
    const postRestoreCollisionBinding = expectedRecorded.afterRestoreManifest.artifacts[0];
    if (!postRestoreCollisionBinding) throw new Error("Post-restore capture is empty");
    await expect(
      restoredArtifactReserve.execute({
        environmentId: scope.environmentId,
        principal: artifactPrincipal(),
        projectId: scope.projectId,
        request: {
          artifactId: postRestoreCollisionBinding.contentReference.artifactId,
          classification: postRestoreCollisionBinding.contentReference.classification,
          mediaType: postRestoreCollisionBinding.contentReference.mediaType,
          redaction: postRestoreCollisionBinding.redaction,
          retention: postRestoreCollisionBinding.retention,
          sha256: "f".repeat(64),
          sizeBytes: postRestoreCollisionBinding.contentReference.sizeBytes,
        },
      }),
    ).rejects.toBeInstanceOf(ArtifactConflictError);

    const restoredRecordedAfterWrite = await new PublishRecordedInteractionFixtureVersion({
      clock: regressionClock("2026-08-28T03:11:00.000Z"),
      versionRepository: restoredRegression,
    }).execute({
      environmentId: scope.environmentId,
      fixtureId: restoredFixtureAfterWrite.version.fixtureId,
      principal: regressionPrincipal(),
      projectId: scope.projectId,
      request: {
        fixtureVersionId: "fixv_recovery_primary_recorded_after_restore",
        interactionCapture: expectedRecorded.afterRestoreManifest,
        name: "Recovery recorded fixture after restore",
        predecessorVersionId: restoredFixtureAfterWrite.version.fixtureVersionId,
      },
    });
    await expect(
      restoredRegression.findRecordedInteractionFixtureContent(
        scope,
        restoredRecordedAfterWrite.version.fixtureVersionId,
      ),
    ).resolves.toMatchObject({
      contentAvailability: "available",
      version: restoredRecordedAfterWrite.version,
    });

    const restoredDatasetAfterWrite = await new PublishRegressionDatasetVersion({
      clock: regressionClock("2026-08-28T03:12:00.000Z"),
      versionRepository: restoredRegression,
    }).execute({
      datasetId: expectedRegression.datasetChild.datasetId,
      environmentId: scope.environmentId,
      principal: regressionPrincipal(),
      projectId: scope.projectId,
      request: {
        datasetVersionId: "datv_recovery_catalog_003",
        fixtureVersions: [
          {
            fixtureId: restoredFixtureAfterWrite.version.fixtureId,
            fixtureVersionId: restoredFixtureAfterWrite.version.fixtureVersionId,
          },
          {
            fixtureId: expectedRegression.secondFixtureRoot.fixtureId,
            fixtureVersionId: expectedRegression.secondFixtureRoot.fixtureVersionId,
          },
        ],
        name: "Recovery regression catalog after restore",
        predecessorVersionId: expectedRegression.datasetChild.datasetVersionId,
      },
    });
    await expect(
      restoredRegression.findDatasetVersion(
        scope,
        restoredDatasetAfterWrite.version.datasetVersionId,
      ),
    ).resolves.toEqual(restoredDatasetAfterWrite.version);

    const restoredRegressionIntents = [
      ...expectedRegressionPublicationIntents(),
      buildRegressionFixtureVersionPublishedOutboxIntent(restoredFixtureAfterWrite.version),
      buildRecordedInteractionFixtureVersionPublishedOutboxIntent(
        restoredRecordedAfterWrite.version,
      ),
      buildRegressionDatasetVersionPublishedOutboxIntent(restoredDatasetAfterWrite.version),
    ].sort((left, right) => Buffer.compare(intentOrderKey(left), intentOrderKey(right)));
    await expect(regressionPublicationIntents(restoredPool)).resolves.toEqual(
      restoredRegressionIntents,
    );

    const sourceRegression = new PostgresRegressionVersionRepository(sourcePool);
    await expect(
      sourceRegression.findFixtureVersion(
        scope,
        restoredFixtureAfterWrite.version.fixtureVersionId,
      ),
    ).resolves.toBeNull();
    await expect(
      sourceRegression.findDatasetVersion(
        scope,
        restoredDatasetAfterWrite.version.datasetVersionId,
      ),
    ).resolves.toBeNull();
    await expect(
      sourceRegression.findRecordedInteractionFixtureVersion(
        scope,
        restoredRecordedAfterWrite.version.fixtureVersionId,
      ),
    ).resolves.toBeNull();
    await expect(regressionPublicationIntents(sourcePool)).resolves.toEqual(
      expectedRegressionPublicationIntents(),
    );
    await expect(
      sourcePool.query<{ count: number }>(
        "SELECT count(*)::integer AS count FROM proofstack_evidence_events WHERE event_id = 'evt_recovery_after_restore'",
      ),
    ).resolves.toMatchObject({ rows: [{ count: 0 }] });
  });
});
