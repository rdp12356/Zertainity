-- =============================================================================
-- Prerequisite Migration for 20261025202854_lock_down_public_education_data_and_destructive_rpc.sql
--
-- Purpose:
--   Production (lsnhzyknfuufscnpixve) created two aggregated read-only views
--   (`public.grouped_colleges` and `public.grouped_schools`) and the backing
--   `last_verified_at` audit columns on `public.colleges` and `public.schools`
--   outside the local migration history. Migration `20261025202854` executes
--   `ALTER VIEW public.grouped_colleges SET (security_invoker = true);` and
--   `ALTER VIEW public.grouped_schools SET (security_invoker = true);`, which
--   fail on a fresh database unless these prerequisites exist first.
--
-- Verification & Parity Source:
--   Reconstructed verbatim from read-only PostgreSQL 17 catalog inspection
--   (`pg_attribute` + `pg_get_viewdef`) on production `lsnhzyknfuufscnpixve`
--   during Phase 16/17 preflight. Zero unrelated tables or views are altered.
--
-- Deployment State:
--   NOT applied to production `lsnhzyknfuufscnpixve` (these exact objects and
--   columns already exist in production; only `supabase migration repair
--   --status applied 20261025202700` is needed if later reconciling prod's
--   `supabase_migrations.schema_migrations` table).
-- =============================================================================

BEGIN;

-- 1. Ensure backing verification timestamp columns exist on base catalog tables
--    (created out-of-band in production; required by grouped_* view queries).
ALTER TABLE IF EXISTS public.colleges
  ADD COLUMN IF NOT EXISTS last_verified_at timestamp with time zone DEFAULT now();

ALTER TABLE IF EXISTS public.schools
  ADD COLUMN IF NOT EXISTS last_verified_at timestamp with time zone DEFAULT now();

-- 2. Recreate public.grouped_colleges with exact production column names/types
--    and security_invoker = true (enforcing underlying colleges RLS).
CREATE OR REPLACE VIEW public.grouped_colleges
WITH (security_invoker = true)
AS
SELECT
  name,
  (min(id::text))::uuid AS id,
  string_agg(DISTINCT location, ', '::text) AS locations,
  max(rating) AS rating,
  max(website) AS website,
  min(rank) AS rank,
  max(last_verified_at) AS last_verified_at,
  count(*) AS branch_count
FROM public.colleges
GROUP BY name;

-- 3. Recreate public.grouped_schools with exact production column names/types
--    and security_invoker = true (enforcing underlying schools RLS).
CREATE OR REPLACE VIEW public.grouped_schools
WITH (security_invoker = true)
AS
SELECT
  name,
  (min(id::text))::uuid AS id,
  string_agg(DISTINCT location, ', '::text) AS locations,
  string_agg(DISTINCT board, ', '::text) AS boards,
  max(rating) AS rating,
  min(fee_range) AS fee_range,
  min(website) AS website,
  max(last_verified_at) AS last_verified_at,
  count(*) AS branch_count
FROM public.schools
GROUP BY name;

-- 4. Least-privilege read grants matching public institutional directory access.
REVOKE ALL ON public.grouped_colleges FROM PUBLIC;
REVOKE ALL ON public.grouped_schools FROM PUBLIC;
GRANT SELECT ON public.grouped_colleges TO anon, authenticated, service_role;
GRANT SELECT ON public.grouped_schools TO anon, authenticated, service_role;

COMMIT;
