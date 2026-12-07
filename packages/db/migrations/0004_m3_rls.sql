-- RLS for the M3 tables, same policy as 0001 (docs/design/11 §5).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['daily_metrics', 'analysis_runs', 'candidates', 'ai_calls'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.org_id'', true)::uuid)
         WITH CHECK (org_id = current_setting(''app.org_id'', true)::uuid)', t);
  END LOOP;
END $$;
