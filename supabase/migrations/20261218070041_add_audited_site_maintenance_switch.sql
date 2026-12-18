-- Dedicated singleton for the public maintenance notice. Legacy site_settings
-- maintenanceMode/maintenance_mode values are not consulted: they were never
-- wired to the live app, so initialize the actual service switch to OFF.
CREATE TABLE IF NOT EXISTS public.site_maintenance (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.site_maintenance (id, enabled) VALUES (1, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.site_maintenance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.site_maintenance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.site_maintenance TO anon, authenticated;
CREATE POLICY "Public can read maintenance status"
  ON public.site_maintenance FOR SELECT TO anon, authenticated USING (id = 1);

-- Public-readable data contains only the switch/time/revision, not actor IDs.
-- All mutations must go through the narrowly authorized, audited RPC.
CREATE OR REPLACE FUNCTION public.set_site_maintenance(
  p_enabled boolean, p_expected_revision integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  previous_state public.site_maintenance%ROWTYPE;
  next_state public.site_maintenance%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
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
$$;

REVOKE ALL ON FUNCTION public.set_site_maintenance(boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_site_maintenance(boolean, integer) TO authenticated;
