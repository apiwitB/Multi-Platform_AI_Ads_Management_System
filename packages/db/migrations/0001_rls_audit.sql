-- Row-level security per org (docs/design/01 §0, 11 §5) and append-only audit_log.
-- App sessions must run: SET LOCAL app.org_id = '<uuid>' inside each transaction.
-- With no app.org_id set, current_setting(..., true) is NULL and every row is hidden (fail closed).
-- FORCE applies the policy even to the table owner. The worker's cross-org work uses role ads_system (BYPASSRLS).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'sessions', 'ad_accounts', 'platform_credentials', 'smartboss_connections',
    'settings', 'proposals', 'proposal_events', 'audit_log', 'outbox'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.org_id'', true)::uuid)
         WITH CHECK (org_id = current_setting(''app.org_id'', true)::uuid)', t);
  END LOOP;
END $$;

-- orgs: a session may read only its own org row.
ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;
ALTER TABLE orgs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON orgs
  USING (id = current_setting('app.org_id', true)::uuid)
  WITH CHECK (id = current_setting('app.org_id', true)::uuid);

-- audit_log is append-only: no UPDATE, DELETE or TRUNCATE, even for the owner.
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- webhook_events has no org_id until the signature is verified and the event is mapped, so it has no RLS.
-- It is written only by the api/worker system role.
