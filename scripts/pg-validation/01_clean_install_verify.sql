-- =============================================================================
-- scripts/pg-validation/01_clean_install_verify.sql
--
-- Execute AFTER applying all 45 local migrations (`20251020091955` ..
-- `20261129000000`) to a fresh empty disposable PostgreSQL 17 / Supabase CLI DB:
--   supabase db reset --local
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -f scripts/pg-validation/01_clean_install_verify.sql
--
-- Verifies every Section 4 clean-install requirement using real pg_catalog
-- checks and rolled-back behavioral DML assertions.
-- =============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  _careers_oid oid;
  _usc_oid oid;
  _id_type text;
  _id_default text;
  _slug_type text;
  _slug_notnull boolean;
  _fk_to_careers bigint;
  _demand_rejected boolean := false;
BEGIN
  SELECT c.oid INTO _careers_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'careers' AND c.relkind = 'r';

  SELECT c.oid INTO _usc_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND c.relkind = 'r';

  ASSERT _careers_oid IS NOT NULL, 'public.careers missing';
  ASSERT _usc_oid IS NOT NULL, 'public.user_saved_careers missing';

  -- 1. Check careers.id is uuid NOT NULL DEFAULT gen_random_uuid()
  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod), pg_get_expr(d.adbin, d.adrelid)
    INTO _id_type, _id_default
  FROM pg_catalog.pg_attribute a
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = _careers_oid AND a.attname = 'id' AND NOT a.attisdropped;

  ASSERT _id_type = 'uuid', format('Expected careers.id uuid, got %s', _id_type);
  ASSERT _id_default ~* 'gen_random_uuid\(\)', format('Unexpected careers.id default: %s', _id_default);

  -- 2. Confirm legacy title/slug/salary columns were removed and NOT NULL cols exist
  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _careers_oid AND attname IN ('title','slug','salary') AND NOT attisdropped
  ), 'Obsolete columns title/slug/salary still present on public.careers';

  ASSERT (
    SELECT COUNT(*) = 4
    FROM pg_catalog.pg_attribute
    WHERE attrelid = _careers_oid
      AND attname IN ('name','category','demand','education')
      AND attnotnull
      AND NOT attisdropped
  ), 'Expected name, category, demand, education NOT NULL on public.careers';

  -- 3. Confirm user_saved_careers.career_slug text NOT NULL + UNIQUE(user_id, career_slug) + NO FK to careers
  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO _slug_type, _slug_notnull
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = _usc_oid AND a.attname = 'career_slug' AND NOT a.attisdropped;

  ASSERT _slug_type = 'text' AND _slug_notnull, 'Expected user_saved_careers.career_slug text NOT NULL';

  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _usc_oid AND attname = 'career_id' AND NOT attisdropped
  ), 'Obsolete column career_id still exists on public.user_saved_careers';

  SELECT COUNT(*) INTO _fk_to_careers
  FROM pg_catalog.pg_constraint
  WHERE confrelid = _careers_oid AND contype = 'f';
  ASSERT _fk_to_careers = 0, format('Expected 0 FKs to careers, found %s', _fk_to_careers);

  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = _usc_oid AND contype = 'u' AND conname = 'user_saved_careers_user_id_career_slug_key'
  ), 'Missing UNIQUE (user_id, career_slug) constraint';

  -- 4. Confirm RLS enabled and least-privilege grants
  ASSERT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = _careers_oid), 'RLS disabled on careers';
  ASSERT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = _usc_oid), 'RLS disabled on user_saved_careers';
  ASSERT (SELECT COUNT(*) >= 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND tablename = 'careers' AND cmd = 'SELECT'), 'public.careers missing SELECT RLS policy';
  ASSERT has_table_privilege('anon', 'public.careers', 'SELECT'), 'anon must be able to SELECT public.careers';
  ASSERT has_table_privilege('authenticated', 'public.careers', 'SELECT'), 'authenticated must be able to SELECT public.careers';
  ASSERT NOT has_table_privilege('anon', 'public.careers', 'INSERT'), 'anon must not INSERT public.careers';
  ASSERT NOT has_table_privilege('anon', 'public.user_saved_careers', 'SELECT'), 'anon must not SELECT user_saved_careers';
  ASSERT NOT has_table_privilege('authenticated', 'public.user_saved_careers', 'UPDATE'), 'authenticated must not UPDATE user_saved_careers';

  -- 5. Confirm demand CHECK rejects 'Moderate' inside subtransaction
  BEGIN
    INSERT INTO public.careers (name, category, demand, education)
    VALUES ('__invalid_demand_probe__', 'Engineering', 'Moderate', 'B.Tech');
  EXCEPTION WHEN check_violation THEN
    _demand_rejected := true;
  END;
  ASSERT _demand_rejected, 'careers_demand_check failed to reject Moderate';
END $$;

ROLLBACK;
