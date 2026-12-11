import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type EvidenceScope,
  encodeReleaseDecisionDefinition,
  RELEASE_DECISION_SCHEMA_VERSION,
  type ReleaseDecisionDefinition,
  ReleaseDecisionDefinitionSchema,
} from "@proofstack/contracts";
import { ReleaseDecisionVerificationBudget } from "@proofstack/core";
import { releaseDecisionInputRepositoryFixture } from "@proofstack/core/testing";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDatabase } from "./migration-runner.js";
import { PostgresReleaseDecisionInputRepository } from "./postgres-release-decision-input-repository.js";
import { storeReleaseDecisionAndIntentOnClient } from "./postgres-release-decision-publication-storage.js";
import { readPostgresHistoricalReleaseDecisionOnClient } from "./postgres-release-decision-reader.js";
import { withExactReadCommittedScopeTransaction } from "./tenant-transaction.js";

const { PROOFSTACK_TEST_DATABASE_URL: databaseUrl } = process.env;
if (!databaseUrl) throw new Error("PROOFSTACK_TEST_DATABASE_URL is required");
const pool = new Pool({ connectionString: databaseUrl });
const inputs = new PostgresReleaseDecisionInputRepository(pool);
const run = randomUUID().replaceAll("-", "").slice(0, 8);
const seed = ReleaseDecisionDefinitionSchema.parse(
  JSON.parse(
    readFileSync(
      new URL("../../contracts/vectors/release-decision-definition-v1.json", import.meta.url),
      "utf8",
    ),
  ).vectors[0].input.definition,
);

function rawRecord(definition: ReleaseDecisionDefinition) {
  const encoded = encodeReleaseDecisionDefinition({ scope: definition.scope, definition });
  const definitionSha256 = createHash("sha256").update(encoded).digest("hex");
  return {
    record: { ...definition, definitionSha256, schemaVersion: RELEASE_DECISION_SCHEMA_VERSION },
    reference: { decisionId: definition.decisionId, definitionSha256 },
    canonical: Buffer.from(encoded).toString("utf8"),
  };
}

async function fixture(namespace: string, evaluatedWithoutEvidence = false) {
  const scope = {
    tenantId: `tenant_hd_${run}_${namespace}`,
    projectId: `project_hd_${run}`,
    environmentId: `env_hd_${run}`,
  };
  const graph = releaseDecisionInputRepositoryFixture(`hd_${run}_${namespace}`, scope);
  await inputs.publishReleaseDecisionInput(graph);
  const { request } = graph;
  const definition: ReleaseDecisionDefinition = {
    ...seed,
    scope,
    candidate: request.candidate,
    selection: request.selection,
    input: {
      decisionInputRequestId: request.decisionInputRequestId,
      definitionSha256: request.definitionSha256,
    },
    disposition: "hold",
    policies: request.evaluations.map((plan) => ({
      state: "unavailable",
      reason: "request_missing",
      mode: plan.mode,
      policy: plan.request.policy,
      request: {
        evaluationRequestId: plan.request.evaluationRequestId,
        definitionSha256: plan.requestSha256,
      },
    })),
  };
  if (evaluatedWithoutEvidence) {
    const stored = definition.policies[0];
    const policy = graph.policies[0];
    const template = seed.policies[0];
    if (!stored || !policy || template?.state !== "evaluated")
      throw new Error("Missing evaluated decision fixture");
    definition.policies[0] = {
      ...template,
      policy: stored.policy,
      request: stored.request,
      mode: stored.mode,
      ruleCount: policy.rules.length,
      rules: policy.rules.map((rule, ruleIndex) => ({
        ruleId: rule.ruleId,
        ruleIndex,
        predicateKind: rule.predicate.kind,
        originalOutcome: "indeterminate",
        nonWaivable: rule.nonWaivable,
        status: "unresolved",
        reason: "evidence_indeterminate",
        supportingApprovals: [],
      })),
    };
  }
  return {
    scope,
    definition,
    ...rawRecord(definition),
    budget: () => new ReleaseDecisionVerificationBudget(request.verificationLimits),
  };
}

function insert(client: Pool | PoolClient, value: ReturnType<typeof rawRecord>) {
  const { record, canonical } = value;
  const { scope, input } = record;
  return client.query(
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
      input.decisionInputRequestId,
      input.definitionSha256,
      canonical,
      record,
    ],
  );
}

async function scoped<T>(
  scope: EvidenceScope,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query(
      "SELECT set_config('proofstack.tenant_id',$1,true),set_config('proofstack.project_id',$2,true),set_config('proofstack.environment_id',$3,true)",
      [scope.tenantId, scope.projectId, scope.environmentId],
    );
    return await run(client);
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}

beforeAll(async () => {
  const { rows } = await pool.query("SELECT current_database() AS name");
  expect(rows).toEqual([{ name: "proofstack_test" }]);
  await migrateDatabase(pool);
});
afterAll(async () => pool.end());

describe("native historical release decision read", () => {
  it("returns the same immutable receipt to concurrent exact retries on separate clients", async () => {
    const entry = await fixture("concurrent");
    const expected = { scope: entry.scope, reference: entry.reference };
    const publish = () =>
      withExactReadCommittedScopeTransaction(pool, entry.scope, (client) =>
        storeReleaseDecisionAndIntentOnClient(client, { expected, record: entry.record }),
      );
    const results = await Promise.all([publish(), publish()]);
    expect(results.filter(({ created }) => created)).toHaveLength(1);
    expect(results.map(({ record }) => record)).toEqual([entry.record, entry.record]);
  });
  it("stores a decision with one event and reuses the first receipt on an exact retry", async () => {
    const entry = await fixture("stored");
    const expected = { scope: entry.scope, reference: entry.reference };
    await scoped(entry.scope, async (client) => {
      await expect(
        storeReleaseDecisionAndIntentOnClient(client, { expected, record: entry.record }),
      ).resolves.toEqual({ created: true, record: entry.record });
      const retry = rawRecord({
        ...entry.definition,
        decidedAt: "2026-10-15T12:03:00.000001Z",
        publisher: { ...entry.definition.publisher, credentialId: "credential_retry" },
      });
      await expect(
        storeReleaseDecisionAndIntentOnClient(client, {
          expected: { scope: entry.scope, reference: retry.reference },
          record: retry.record,
        }),
      ).resolves.toEqual({ created: false, record: entry.record });
      const changed = rawRecord({ ...entry.definition, rationale: "Different release intent" });
      await expect(
        storeReleaseDecisionAndIntentOnClient(client, {
          expected: { scope: entry.scope, reference: changed.reference },
          record: changed.record,
        }),
      ).rejects.toThrow();
      const event = await client.query(
        `SELECT payload FROM public.proofstack_outbox
         WHERE tenant_id=$1 AND aggregate_type='release_decision' AND aggregate_id=$2`,
        [entry.scope.tenantId, entry.record.decisionId],
      );
      expect(event.rows).toEqual([
        {
          payload: {
            projectId: entry.scope.projectId,
            environmentId: entry.scope.environmentId,
            ...entry.reference,
            decidedAt: entry.record.decidedAt,
          },
        },
      ]);
    });
  });

  it("rolls back the decision if the outbox key already has a conflicting event", async () => {
    const entry = await fixture("eventconflict");
    await scoped(entry.scope, async (client) => {
      await client.query(
        `INSERT INTO public.proofstack_outbox
         (tenant_id,event_type,aggregate_type,aggregate_id,schema_version,payload,created_at)
         VALUES ($1,'release.decision.recorded','release_decision',$2,'0.1','{}',now())`,
        [entry.scope.tenantId, entry.record.decisionId],
      );
      await client.query("SAVEPOINT before_decision");
      await expect(
        storeReleaseDecisionAndIntentOnClient(client, {
          expected: { scope: entry.scope, reference: entry.reference },
          record: entry.record,
        }),
      ).rejects.toMatchObject({ code: "23505" });
      await client.query("ROLLBACK TO SAVEPOINT before_decision");
      await expect(
        readPostgresHistoricalReleaseDecisionOnClient(
          client,
          entry.scope,
          entry.reference,
          entry.budget(),
        ),
      ).resolves.toBeNull();
    });
  });

  it("rejects an evaluated finding when the owning job was never recorded", async () => {
    const entry = await fixture("missingjob", true);
    await insert(pool, entry);
    await scoped(entry.scope, async (client) => {
      await expect(
        readPostgresHistoricalReleaseDecisionOnClient(
          client,
          entry.scope,
          entry.reference,
          entry.budget(),
        ),
      ).rejects.toMatchObject({
        reason: "source_read_failed",
        cause: { reason: "original_unavailable" },
      });
    });
  });
  it("retains its owning transaction and reads only the exact scope despite colliding decision IDs", async () => {
    const [one, two, three] = await Promise.all([fixture("one"), fixture("two"), fixture("three")]);
    await Promise.all([insert(pool, one), insert(pool, two), insert(pool, three)]);
    for (const entry of [one, two, three]) {
      await scoped(entry.scope, async (client) => {
        const before = await client.query("SELECT txid_current() AS id");
        await expect(
          readPostgresHistoricalReleaseDecisionOnClient(
            client,
            entry.scope,
            entry.reference,
            entry.budget(),
          ),
        ).resolves.toEqual(entry.record);
        expect((await client.query("SELECT txid_current() AS id")).rows).toEqual(before.rows);
        await expect(
          readPostgresHistoricalReleaseDecisionOnClient(
            client,
            { ...entry.scope, environmentId: "env_unrelated" },
            entry.reference,
            entry.budget(),
          ),
        ).resolves.toBeNull();
      });
    }
    await scoped(one.scope, async (client) => {
      await expect(
        readPostgresHistoricalReleaseDecisionOnClient(
          client,
          one.scope,
          two.reference,
          one.budget(),
        ),
      ).rejects.toMatchObject({ reason: "source_read_failed" });
    });
  });

  it("rejects canonical data that disagrees with the record and decisions without the same-scope input", async () => {
    const entry = await fixture("constraints");
    await expect(
      insert(pool, { ...entry, canonical: `${entry.canonical} ` }),
    ).rejects.toMatchObject({ code: "23514" });
    const missing = rawRecord({
      ...entry.definition,
      input: { ...entry.record.input, decisionInputRequestId: "missing_input" },
    });
    await expect(insert(pool, missing)).rejects.toMatchObject({ code: "23503" });
  });

  it("does not allow rewriting or deleting history", async () => {
    const entry = await fixture("immutable");
    await insert(pool, entry);
    await expect(
      pool.query(
        "UPDATE public.proofstack_release_decisions SET record=record WHERE tenant_id=$1",
        [entry.scope.tenantId],
      ),
    ).rejects.toThrow();
    await expect(
      pool.query("DELETE FROM public.proofstack_release_decisions WHERE tenant_id=$1", [
        entry.scope.tenantId,
      ]),
    ).rejects.toThrow();
  });

  it("enforces forced row scope for a separately granted test reader", async () => {
    const entry = await fixture("rls");
    await insert(pool, entry);
    await scoped(entry.scope, async (client) => {
      const role = `test_hd_${run}`;
      await client.query(`CREATE ROLE ${role} NOLOGIN`);
      const absent = await client.query(
        "SELECT has_table_privilege($1, 'public.proofstack_release_decisions', 'SELECT') AS allowed",
        [role],
      );
      expect(absent.rows).toEqual([{ allowed: false }]);
      await client.query(`GRANT SELECT ON public.proofstack_release_decisions TO ${role}`);
      await client.query(`SET LOCAL ROLE ${role}`);
      expect(
        (await client.query("SELECT decision_id FROM public.proofstack_release_decisions")).rows,
      ).toEqual([{ decision_id: entry.record.decisionId }]);
      await client.query("SELECT set_config('proofstack.project_id','outside_project',true)");
      expect(
        (await client.query("SELECT decision_id FROM public.proofstack_release_decisions")).rows,
      ).toEqual([]);
    });
  });
});
