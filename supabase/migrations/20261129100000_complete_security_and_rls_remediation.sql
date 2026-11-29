-- =============================================================================
-- Final Security & RLS Remediation Migration
--
-- Fixes remaining database security, privilege, search_path, and RLS parity gaps
-- discovered during end-to-end audit across local clean install and production:
--   1. Fix `get_all_users_with_roles()` and `get_users_with_roles()` so they
--      actually return rows for authorized `service_role` callers (while remaining
--      revoked from PUBLIC/anon/authenticated) and enforce `SET search_path = ''`.
--   2. Allow `'owner'` role to manage `public.exams` alongside `'admin'`.
--   3. Remove client-forgable `INSERT` policy & write privileges on
--      `public.user_activity_log`, keeping server-only inserts via `log_user_activity()`
--      or `service_role`.
--   4. Harden `admin_update_profile_audited()` so non-owner admins cannot modify
--      another owner's profile.
--   5. Harden `log_user_activity()` and `handle_new_user_profile()` `search_path`
--      to `pg_catalog, public`.
--   6. Ensure least-privilege grants & `FORCE ROW LEVEL SECURITY` across internal
--      and student-private tables (`rate_limit_log`, `impersonations`,
--      `content_reviews`, `api_request_limits`, `admin_email_entitlements`,
--      `user_saved_careers`, `audit_log`).
-- =============================================================================

BEGIN;

-- 1. Fix service_role directory RPCs (`get_all_users_with_roles` & `get_users_with_roles`)
CREATE OR REPLACE FUNCTION public.get_all_users_with_roles()
RETURNS TABLE (
  id uuid,
  email text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  roles public.app_role[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND (
    auth.uid() IS NULL OR NOT (
      public.is_owner(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)
    )
  ) THEN
    RAISE EXCEPTION 'Forbidden: service_role or admin/owner required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    au.id,
    au.email::text,
    au.created_at,
    au.last_sign_in_at,
    COALESCE(
      pg_catalog.array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL),
      ARRAY[]::public.app_role[]
    ) AS roles
  FROM auth.users au
  LEFT JOIN public.user_roles ur ON au.id = ur.user_id
  GROUP BY au.id, au.email, au.created_at, au.last_sign_in_at
  ORDER BY au.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_all_users_with_roles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_all_users_with_roles() TO service_role;

CREATE OR REPLACE FUNCTION public.get_users_with_roles()
RETURNS TABLE (
  user_id uuid,
  email text,
  roles text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND (
    auth.uid() IS NULL OR NOT (
      public.is_owner(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)
    )
  ) THEN
    RAISE EXCEPTION 'Forbidden: service_role or admin/owner required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    au.id AS user_id,
    au.email::text AS email,
    COALESCE(
      pg_catalog.array_agg(ur.role::text) FILTER (WHERE ur.role IS NOT NULL),
      ARRAY[]::text[]
    ) AS roles
  FROM auth.users au
  LEFT JOIN public.user_roles ur ON au.id = ur.user_id
  GROUP BY au.id, au.email
  ORDER BY au.email;
END;
$$;

REVOKE ALL ON FUNCTION public.get_users_with_roles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_users_with_roles() TO service_role;

-- 2. Include `'owner'` in `public.exams` management RLS
DROP POLICY IF EXISTS "Admins can manage exams" ON public.exams;
CREATE POLICY "Admins and owners can manage exams"
  ON public.exams
  FOR ALL
  TO authenticated
  USING (public.is_owner((SELECT auth.uid())) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
  WITH CHECK (public.is_owner((SELECT auth.uid())) OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));

-- 3. Remove client-forgable `INSERT` access on `public.user_activity_log`
DROP POLICY IF EXISTS "System can insert activity logs" ON public.user_activity_log;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_activity_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.user_activity_log TO service_role;

-- 4. Prevent non-owner admins from altering an owner's profile via `admin_update_profile_audited`
CREATE OR REPLACE FUNCTION public.admin_update_profile_audited(
  p_actor_user_id uuid, p_target_user_id uuid, p_changes jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = ''
AS $function$
DECLARE
  changed_rows integer;
  field_name text;
  field_value jsonb;
  actor_is_owner boolean;
  target_is_owner boolean;
BEGIN
  IF p_actor_user_id IS NULL OR p_target_user_id IS NULL
    OR p_changes IS NULL OR pg_catalog.jsonb_typeof(p_changes) <> 'object'
    OR p_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid profile update' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_user_id
      AND role IN ('admin'::public.app_role, 'owner'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_user_id AND role = 'owner'::public.app_role
  ) INTO actor_is_owner;
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_target_user_id AND role = 'owner'::public.app_role
  ) INTO target_is_owner;

  IF target_is_owner AND p_actor_user_id <> p_target_user_id AND NOT actor_is_owner THEN
    RAISE EXCEPTION 'Only an owner can modify another owner profile' USING ERRCODE = '42501';
  END IF;

  FOR field_name, field_value IN SELECT key, value FROM pg_catalog.jsonb_each(p_changes)
  LOOP
    IF field_name NOT IN ('display_name', 'phone_number', 'location', 'bio')
      OR (field_value <> 'null'::jsonb AND pg_catalog.jsonb_typeof(field_value) <> 'string')
      OR (field_name = 'bio' AND pg_catalog.length(p_changes ->> field_name) > 2000)
      OR (field_name <> 'bio' AND pg_catalog.length(p_changes ->> field_name) > 200) THEN
      RAISE EXCEPTION 'Invalid profile field' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  UPDATE public.user_profiles
  SET display_name = CASE WHEN p_changes ? 'display_name' THEN p_changes ->> 'display_name' ELSE display_name END,
      phone_number = CASE WHEN p_changes ? 'phone_number' THEN p_changes ->> 'phone_number' ELSE phone_number END,
      location = CASE WHEN p_changes ? 'location' THEN p_changes ->> 'location' ELSE location END,
      bio = CASE WHEN p_changes ? 'bio' THEN p_changes ->> 'bio' ELSE bio END
  WHERE id = p_target_user_id;
  GET DIAGNOSTICS changed_rows = ROW_COUNT;
  IF changed_rows <> 1 THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.audit_log (user_id, target_user_id, action, before_snapshot, after_snapshot)
  VALUES (p_actor_user_id, p_target_user_id, 'user_profile_updated', NULL,
    pg_catalog.jsonb_build_object('changed_fields',
      (SELECT pg_catalog.jsonb_agg(key) FROM pg_catalog.jsonb_object_keys(p_changes) AS key)));
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_update_profile_audited(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_profile_audited(uuid,uuid,jsonb) TO service_role;

-- 5. Lock search_path on remaining SECURITY DEFINER functions (pg_catalog before public)
DO $$
BEGIN
  IF to_regprocedure('public.log_user_activity(uuid, text, jsonb)') IS NOT NULL THEN
    ALTER FUNCTION public.log_user_activity(uuid, text, jsonb) SET search_path = pg_catalog, public;
  END IF;
  IF to_regprocedure('public.handle_new_user_profile()') IS NOT NULL THEN
    ALTER FUNCTION public.handle_new_user_profile() SET search_path = pg_catalog, public;
  END IF;
END $$;

-- 6. Internal/private table grant revocation & FORCE ROW LEVEL SECURITY
DO $$
DECLARE
  _tbl text;
BEGIN
  FOREACH _tbl IN ARRAY ARRAY['rate_limit_log', 'impersonations', 'content_reviews', 'api_request_limits', 'admin_email_entitlements']
  LOOP
    IF to_regclass('public.' || _tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', _tbl);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', _tbl);
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.rate_limit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.impersonations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.content_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE public.api_request_limits FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_saved_careers FORCE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE ON TABLE public.audit_log FROM PUBLIC, anon, authenticated;

COMMIT;
