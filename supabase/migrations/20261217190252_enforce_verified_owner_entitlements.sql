-- Enforce verified owner entitlements at the database boundary.
-- The environment-specific owner allowlist is stored in the protected
-- public.admin_email_entitlements table; no personal identifiers are embedded here.
CREATE SCHEMA IF NOT EXISTS zertainity_security;
REVOKE ALL ON SCHEMA zertainity_security FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION zertainity_security.enforce_owner_role_entitlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.role = 'owner'::public.app_role THEN
    PERFORM 1 FROM auth.users u
      JOIN public.admin_email_entitlements e ON e.email = lower(btrim(u.email))
      WHERE u.id = NEW.user_id AND u.email_confirmed_at IS NOT NULL
        AND e.role = 'owner'::public.app_role
      FOR SHARE OF u, e;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Owner role requires a verified, approved owner email' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION zertainity_security.enforce_owner_role_entitlement() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION zertainity_security.protect_owner_email_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = OLD.id AND role = 'owner'::public.app_role) THEN
    IF NEW.email_confirmed_at IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.admin_email_entitlements e
      WHERE e.email = lower(btrim(NEW.email)) AND e.role = 'owner'::public.app_role
    ) THEN
      RAISE EXCEPTION 'Owner email must remain verified and approved; use controlled ownership recovery' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION zertainity_security.protect_owner_email_change() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION zertainity_security.prevent_stale_owner_entitlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.email = OLD.email AND NEW.role = OLD.role THEN RETURN NEW; END IF;
  END IF;
  IF OLD.role = 'owner'::public.app_role AND EXISTS (
    SELECT 1 FROM auth.users u JOIN public.user_roles r ON r.user_id=u.id
    WHERE lower(btrim(u.email))=OLD.email AND r.role='owner'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Revoke the active owner role before changing its entitlement' USING ERRCODE='42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION zertainity_security.prevent_stale_owner_entitlement() FROM PUBLIC, anon, authenticated, service_role;

DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_roles r JOIN auth.users u ON u.id=r.user_id
    LEFT JOIN public.admin_email_entitlements e ON e.email=lower(btrim(u.email)) AND e.role='owner'::public.app_role
    WHERE r.role='owner'::public.app_role AND (u.email_confirmed_at IS NULL OR e.email IS NULL)
  ) THEN
    RAISE EXCEPTION 'Existing unapproved owner must be reconciled before enabling guard';
  END IF;
END;
$verify$;

DROP TRIGGER IF EXISTS enforce_verified_owner_entitlement ON public.user_roles;
CREATE TRIGGER enforce_verified_owner_entitlement
BEFORE INSERT OR UPDATE OF user_id, role ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION zertainity_security.enforce_owner_role_entitlement();

DROP TRIGGER IF EXISTS protect_verified_owner_email ON auth.users;
CREATE TRIGGER protect_verified_owner_email
BEFORE UPDATE OF email, email_confirmed_at ON auth.users
FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email OR OLD.email_confirmed_at IS DISTINCT FROM NEW.email_confirmed_at)
EXECUTE FUNCTION zertainity_security.protect_owner_email_change();

DROP TRIGGER IF EXISTS prevent_stale_owner_entitlement ON public.admin_email_entitlements;
CREATE TRIGGER prevent_stale_owner_entitlement
BEFORE DELETE OR UPDATE OF email, role ON public.admin_email_entitlements
FOR EACH ROW EXECUTE FUNCTION zertainity_security.prevent_stale_owner_entitlement();
