-- =============================================================================
-- Zertainity: Reproducible PostgreSQL Validation Suite for 20261128* Migrations
--
-- SAFETY: Execute ONLY inside a disposable local PostgreSQL 17 instance
-- (e.g. Docker `postgres:17` or `supabase db start`) or a dedicated staging DB.
-- NEVER run against production (`lsnhzyknfuufscnpixve`).
--
-- Example isolated execution via Docker + psql:
--   docker run --rm -d --name pg-zertainity-val -e POSTGRES_PASSWORD=postgres -p 54329:5432 postgres:17
--   (apply Supabase auth stub + repo migrations 20251020* .. 20261128* in order)
--   psql postgresql://postgres:postgres@127.0.0.1:54329/postgres -v ON_ERROR_STOP=1 -f scripts/validate-migrations.sql
-- =============================================================================

\echo '=== 1. VERIFY MIGRATION 1: 20261128000000_harden_storage_monitoring_rpcs ==='
DO $$
DECLARE
  _cfg text[];
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'clear_educational_data'
  ) THEN
    RAISE EXCEPTION 'FAIL: public.clear_educational_data() must not exist after Migration 1';
  END IF;

  SELECT p.proconfig INTO _cfg
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'get_db_size';

  IF _cfg IS NULL OR NOT ('search_path=public, pg_catalog' = ANY(_cfg)) THEN
    RAISE EXCEPTION 'FAIL: public.get_db_size() missing fixed search_path=public, pg_catalog (got %)', _cfg;
  END IF;

  IF has_function_privilege('anon', 'public.get_db_size()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: anon must NOT have EXECUTE on public.get_db_size()';
  END IF;

  IF has_function_privilege('service_role', 'public.get_db_size()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service_role must NOT have EXECUTE on public.get_db_size() (requires auth.uid() admin/owner session)';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.get_db_size()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: authenticated must have EXECUTE on public.get_db_size()';
  END IF;
END $$;

\echo '=== 2. VERIFY MIGRATION 2: 20261128100000_distributed_rate_limiting ==='
DO $$
DECLARE
  _rls boolean;
  _force boolean;
  _allowed boolean;
  _rows_before bigint;
  _rows_after bigint;
  _purged integer;
BEGIN
  SELECT relrowsecurity, relforcerowsecurity
    INTO _rls, _force
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'rate_limit_log';

  IF NOT (_rls AND _force) THEN
    RAISE EXCEPTION 'FAIL: public.rate_limit_log must have RLS enabled and forced';
  END IF;

  IF has_table_privilege('anon', 'public.rate_limit_log', 'SELECT')
     OR has_table_privilege('authenticated', 'public.rate_limit_log', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: client roles must not read public.rate_limit_log';
  END IF;

  IF has_function_privilege('anon', 'public.check_rate_limit(text,text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_rate_limit(text,text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: only service_role may execute check_rate_limit()';
  END IF;

  -- Limit enforcement & denied-request non-bloat
  DELETE FROM public.rate_limit_log WHERE resource = 'pg-val-test';
  FOR i IN 1..3 LOOP
    SELECT public.check_rate_limit('key-1', 'pg-val-test', 3, 60) INTO _allowed;
    IF NOT _allowed THEN RAISE EXCEPTION 'FAIL: request % should be allowed', i; END IF;
  END LOOP;

  SELECT COUNT(*) INTO _rows_before FROM public.rate_limit_log WHERE resource = 'pg-val-test';
  SELECT public.check_rate_limit('key-1', 'pg-val-test', 3, 60) INTO _allowed;
  IF _allowed THEN RAISE EXCEPTION 'FAIL: 4th request must be denied'; END IF;
  SELECT COUNT(*) INTO _rows_after FROM public.rate_limit_log WHERE resource = 'pg-val-test';

  IF _rows_before <> 3 OR _rows_after <> 3 THEN
    RAISE EXCEPTION 'FAIL: denied request bloated rate_limit_log (% -> %)', _rows_before, _rows_after;
  END IF;

  -- Invalid argument check
  BEGIN
    PERFORM public.check_rate_limit('', 'pg-val-test', 3, 60);
    RAISE EXCEPTION 'FAIL: empty _key must raise 22023';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- Cleanup check
  INSERT INTO public.rate_limit_log (key, resource, created_at)
  VALUES ('old-key', 'pg-val-test', now() - interval '2 hours');
  SELECT public.cleanup_rate_limit_log(interval '1 hour') INTO _purged;
  IF _purged < 1 THEN
    RAISE EXCEPTION 'FAIL: cleanup_rate_limit_log did not remove expired rows';
  END IF;
  DELETE FROM public.rate_limit_log WHERE resource = 'pg-val-test';
END $$;

\echo '=== 3. VERIFY MIGRATION 3: 20261128200000_fix_fk_cascades_for_account_deletion ==='
DO $$
DECLARE
  _rec record;
BEGIN
  FOR _rec IN
    SELECT * FROM (VALUES
      ('suspended_users', 'suspended_by', 'n'::"char"),
      ('site_settings', 'updated_by', 'n'::"char"),
      ('analysis_configurations', 'created_by', 'n'::"char"),
      ('analysis_results', 'user_id', 'n'::"char"),
      ('impersonations', 'admin_id', 'n'::"char"),
      ('impersonations', 'target_user_id', 'n'::"char"),
      ('career_history', 'user_id', 'c'::"char")
    ) AS expected(tbl, col, del_type)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_class rc ON rc.oid = c.conrelid
      JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      JOIN pg_attribute a ON a.attrelid = rc.oid AND a.attnum = c.conkey[1]
      WHERE rn.nspname = 'public'
        AND rc.relname = _rec.tbl
        AND a.attname = _rec.col
        AND c.contype = 'f'
        AND c.confrelid = 'auth.users'::regclass
        AND c.confdeltype = _rec.del_type
        AND c.convalidated
    ) THEN
      RAISE EXCEPTION 'FAIL: Missing expected validated FK on public.%.% (action=%)', _rec.tbl, _rec.col, _rec.del_type;
    END IF;
  END LOOP;
END $$;

\echo '=== 4. SYNTHETIC USER DELETION CASCADE & SET NULL TEST ==='
BEGIN;
INSERT INTO auth.users (id, email)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'synthetic-admin@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'synthetic-student@example.test')
ON CONFLICT DO NOTHING;

INSERT INTO public.suspended_users (user_id, suspended_by, reason)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'val-test')
ON CONFLICT DO NOTHING;

INSERT INTO public.impersonations (id, token, admin_id, target_user_id, expires_at, used)
VALUES
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'tok-synth-val', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', now() + interval '15 min', false),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc4', 'tok-synth-val-2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', now() + interval '15 min', false);

INSERT INTO public.career_history (id, user_id, education_level, top_recommendation)
VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd4', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'after-12th', 'Data Scientist');

INSERT INTO public.analysis_results (id, user_id, algorithm_version, input_snapshot, result)
VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '1.0', '{}'::jsonb, '{}'::jsonb);

DELETE FROM auth.users WHERE id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

DO $$
DECLARE
  _ch_count int;
  _imp_target uuid;
  _imp_admin uuid;
  _susp_by uuid;
  _ar_user uuid;
BEGIN
  SELECT COUNT(*) INTO _ch_count FROM public.career_history WHERE id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';
  SELECT target_user_id INTO _imp_target FROM public.impersonations WHERE id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
  SELECT admin_id INTO _imp_admin FROM public.impersonations WHERE id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4';
  SELECT suspended_by INTO _susp_by FROM public.suspended_users WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  SELECT user_id INTO _ar_user FROM public.analysis_results WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5';

  IF _ch_count <> 0 THEN RAISE EXCEPTION 'FAIL: career_history did not CASCADE delete'; END IF;
  IF _imp_target IS NOT NULL THEN RAISE EXCEPTION 'FAIL: impersonations.target_user_id was not SET NULL'; END IF;
  IF _imp_admin IS NOT NULL THEN RAISE EXCEPTION 'FAIL: impersonations.admin_id was not SET NULL'; END IF;
  IF _susp_by IS NOT NULL THEN RAISE EXCEPTION 'FAIL: suspended_users.suspended_by was not SET NULL'; END IF;
  IF _ar_user IS NOT NULL THEN RAISE EXCEPTION 'FAIL: analysis_results.user_id was not SET NULL'; END IF;
END $$;
ROLLBACK;

\echo '=== 5. VERIFY DIRECTORY RPC & SECURITY REMEDIATION MIGRATION ==='
DO $$
DECLARE
  _dir_cnt bigint;
BEGIN
  IF has_function_privilege('anon', 'public.get_all_users_with_roles()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_all_users_with_roles()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: client roles must not EXECUTE get_all_users_with_roles()';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_all_users_with_roles()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service_role must EXECUTE get_all_users_with_roles()';
  END IF;
  IF has_table_privilege('anon', 'public.user_activity_log', 'INSERT')
     OR has_table_privilege('authenticated', 'public.user_activity_log', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: client roles must not INSERT public.user_activity_log directly';
  END IF;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SELECT COUNT(*) INTO _dir_cnt FROM public.get_all_users_with_roles();
END $$;

\echo '=== ALL POSTGRES VALIDATION CHECKS PASSED ==='
