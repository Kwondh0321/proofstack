-- Historical storage only. A decision publisher requires a separate guarded transaction.
CREATE TABLE public.proofstack_release_decisions (
  tenant_id varchar(64) NOT NULL,
  project_id varchar(64) NOT NULL,
  environment_id varchar(64) NOT NULL,
  decision_id varchar(64) NOT NULL,
  definition_sha256 char(64) NOT NULL,
  input_id varchar(64) NOT NULL,
  input_sha256 char(64) NOT NULL,
  canonical_utf8 text NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (tenant_id, decision_id),
  FOREIGN KEY (tenant_id, project_id, environment_id, input_id, input_sha256)
    REFERENCES public.proofstack_release_decision_inputs
      (tenant_id, project_id, environment_id, input_id, definition_sha256),
  CHECK (
    decision_id ~ '^[a-z][a-z0-9_]{2,63}$'
    AND definition_sha256 ~ '^[0-9a-f]{64}$'
    AND octet_length(canonical_utf8) <= 2101248
    AND octet_length(record::text) <= 4194304
  ),
  CHECK ((
    record->>'schemaVersion' = '0.1'
    AND record->>'decisionId' = decision_id
    AND record->>'definitionSha256' = definition_sha256
    AND record#>>'{scope,tenantId}' = tenant_id
    AND record#>>'{scope,projectId}' = project_id
    AND record#>>'{scope,environmentId}' = environment_id
    AND record#>>'{input,decisionInputRequestId}' = input_id
    AND record#>>'{input,definitionSha256}' = input_sha256
    AND encode(sha256(convert_to(canonical_utf8, 'UTF8')), 'hex') = definition_sha256
    AND canonical_utf8::jsonb = jsonb_build_object(
      'schemaVersion', '0.1',
      'definitionDomain', 'proofstack.release-decision.v1',
      'encodingVersion', 'proofstack.release-decision-definition-jcs.v1',
      'scope', record->'scope',
      'definition', record-ARRAY['schemaVersion', 'definitionSha256']
    )
  ) IS TRUE)
);

CREATE TRIGGER proofstack_release_decisions_append_only
  BEFORE UPDATE OR DELETE ON public.proofstack_release_decisions
  FOR EACH ROW EXECUTE FUNCTION public.proofstack_reject_append_only_mutation();

ALTER TABLE public.proofstack_release_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proofstack_release_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY proofstack_release_decisions_scope ON public.proofstack_release_decisions
  USING (
    tenant_id = NULLIF(current_setting('proofstack.tenant_id', true), '')
    AND project_id = NULLIF(current_setting('proofstack.project_id', true), '')
    AND environment_id = NULLIF(current_setting('proofstack.environment_id', true), '')
  );
REVOKE ALL ON TABLE public.proofstack_release_decisions FROM PUBLIC;
