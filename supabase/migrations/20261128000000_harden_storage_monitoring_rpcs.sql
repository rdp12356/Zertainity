-- ─────────────────────────────────────────────────────────────────────────────
-- P0 Security Hardening: Drop destructive clear_educational_data() RPC and
-- restrict get_db_size() to authenticated admins/owners with fixed search_path.
--
-- Safe Rollback (never restore unguarded PUBLIC/anon execution):
--   If get_db_size() must be reverted to service-only access without app_role
--   checks, replace the IF guard with `auth.role() = 'service_role'` and keep
--   `REVOKE ALL ... FROM PUBLIC, anon, authenticated`. Do NOT restore
--   clear_educational_data().
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Remove unnecessary destructive TRUNCATE RPC completely
DROP FUNCTION IF EXISTS public.clear_educational_data();

-- 2. Harden get_db_size() with fixed search_path and admin/owner guard
CREATE OR REPLACE FUNCTION public.get_db_size()
RETURNS TABLE (size bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.is_owner(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'Forbidden: admin or owner role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT pg_database_size(current_database());
END;
$$;

-- 3. Revoke default PUBLIC/anon/service_role execution and restrict to authenticated
--    admin/owner sessions (internal auth.uid() guard requires an authenticated JWT;
--    no legitimate service_role caller exists).
REVOKE ALL ON FUNCTION public.get_db_size() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_db_size() TO authenticated;
