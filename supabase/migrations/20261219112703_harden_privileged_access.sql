-- Restrict account mutations to audited backend endpoints.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.user_roles, public.suspended_users FROM PUBLIC, anon, authenticated;
-- Keep read policies and owner-only role permission editor intact.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE CREATE ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION private.active_actor(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT COALESCE((SELECT auth.uid()) = _user_id, false) AND EXISTS (
 SELECT 1 FROM auth.users u WHERE u.id = _user_id
 AND u.email_confirmed_at IS NOT NULL
 AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
 AND NOT EXISTS (SELECT 1 FROM public.suspended_users s WHERE s.user_id=u.id));
$$;
REVOKE ALL ON FUNCTION private.active_actor(uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION private.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT private.active_actor(_user_id) AND EXISTS (
 SELECT 1 FROM public.user_roles r JOIN auth.users u ON u.id=r.user_id
 WHERE r.user_id=_user_id AND r.role=_role AND
 (r.role <> 'owner'::public.app_role OR EXISTS (
 SELECT 1 FROM public.admin_email_entitlements e WHERE e.email=lower(btrim(u.email)) AND e.role='owner'::public.app_role)));
$$;
CREATE OR REPLACE FUNCTION private.has_permission(_user_id uuid, _permission public.app_permission)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT private.active_actor(_user_id) AND EXISTS (
 SELECT 1 FROM public.user_roles r JOIN public.role_permissions p ON r.role=p.role JOIN auth.users u ON u.id=r.user_id
 WHERE r.user_id=_user_id AND p.permission=_permission AND
 (r.role <> 'owner'::public.app_role OR EXISTS (
 SELECT 1 FROM public.admin_email_entitlements e WHERE e.email=lower(btrim(u.email)) AND e.role='owner'::public.app_role)));
$$;
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT private.has_role(_user_id,_role);
$$;
CREATE OR REPLACE FUNCTION public.has_permission(_user_id uuid, _permission public.app_permission)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT private.has_permission(_user_id,_permission);
$$;
CREATE OR REPLACE FUNCTION public.is_owner(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT private.has_role(_user_id,'owner'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION private.get_shared_result_by_slug(p_slug text)
 RETURNS TABLE(education_level text, strengths text, recommendations jsonb, top_recommendation text, top_match_percent integer, display_name text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT sr.education_level, sr.strengths, sr.recommendations,
         sr.top_recommendation, sr.top_match_percent, NULL::text AS display_name, sr.created_at
  FROM public.shared_results AS sr
  WHERE sr.slug = p_slug
    AND p_slug ~ '^[a-z0-9]{12}$'
  LIMIT 1;
$function$
;

CREATE OR REPLACE FUNCTION private.set_site_maintenance(p_enabled boolean, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  previous_state public.site_maintenance%ROWTYPE;
  next_state public.site_maintenance%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT (private.has_role(actor,'owner'::public.app_role) OR private.has_role(actor,'admin'::public.app_role)) OR NOT EXISTS (
    SELECT 1 FROM auth.users u
    JOIN public.user_roles r ON r.user_id = u.id
    WHERE u.id = actor AND u.email_confirmed_at IS NOT NULL
      AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
      AND r.role IN ('owner'::public.app_role, 'admin'::public.app_role)
      AND NOT EXISTS (SELECT 1 FROM public.suspended_users s WHERE s.user_id = u.id)
  ) THEN
    RAISE EXCEPTION 'Verified active administrator required' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0 THEN
    RAISE EXCEPTION 'Invalid maintenance request' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO STRICT previous_state FROM public.site_maintenance WHERE id = 1 FOR UPDATE;
  IF previous_state.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'Maintenance status changed; refresh and retry' USING ERRCODE = '40001';
  END IF;
  IF previous_state.enabled = p_enabled THEN
    RETURN pg_catalog.to_jsonb(previous_state);
  END IF;

  UPDATE public.site_maintenance
    SET enabled = p_enabled, revision = revision + 1, updated_at = pg_catalog.now()
    WHERE id = 1 RETURNING * INTO STRICT next_state;

  INSERT INTO public.audit_log (user_id, action, before_snapshot, after_snapshot)
  VALUES (
    actor,
    CASE WHEN p_enabled THEN 'maintenance_enabled' ELSE 'maintenance_disabled' END,
    pg_catalog.to_jsonb(previous_state),
    pg_catalog.to_jsonb(next_state)
  );
  RETURN pg_catalog.to_jsonb(next_state);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_shared_result_by_slug(p_slug text)
RETURNS TABLE(education_level text, strengths text, recommendations jsonb, top_recommendation text, top_match_percent integer, display_name text, created_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT * FROM private.get_shared_result_by_slug(p_slug);
$$;
CREATE OR REPLACE FUNCTION public.set_site_maintenance(p_enabled boolean,p_expected_revision integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
 SELECT private.set_site_maintenance(p_enabled,p_expected_revision);
$$;
REVOKE ALL ON FUNCTION private.has_permission(uuid,public.app_permission) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.has_permission(uuid,public.app_permission) TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.has_role(uuid,public.app_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.has_role(uuid,public.app_role) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.has_permission(uuid,public.app_permission) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_permission(uuid,public.app_permission) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.has_role(uuid,public.app_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid,public.app_role) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.is_owner(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_owner(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.set_site_maintenance(boolean,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.set_site_maintenance(boolean,integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_site_maintenance(boolean,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_site_maintenance(boolean,integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.get_shared_result_by_slug(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.get_shared_result_by_slug(text) TO authenticated, service_role, anon;
REVOKE ALL ON FUNCTION public.get_shared_result_by_slug(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shared_result_by_slug(text) TO authenticated, service_role, anon;
-- Fail atomically if an unexpected grant remains.
DO $$ BEGIN
 IF has_table_privilege('authenticated','public.user_roles','INSERT, UPDATE, DELETE')
 OR has_table_privilege('authenticated','public.suspended_users','INSERT, UPDATE, DELETE')
 OR has_function_privilege('authenticated','private.active_actor(uuid)','EXECUTE')
 OR has_function_privilege('anon','public.set_site_maintenance(boolean,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected privileged access remains'; END IF;
END $$;
NOTIFY pgrst, 'reload schema';
