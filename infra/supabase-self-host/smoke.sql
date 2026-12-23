-- Synthetic RLS probe; transaction is rolled back and CI must have a fresh isolated DB.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE public.zertainity_ci_probe (owner_id uuid NOT NULL, payload text NOT NULL);
ALTER TABLE public.zertainity_ci_probe ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.zertainity_ci_probe TO anon, authenticated;
CREATE POLICY own_rows ON public.zertainity_ci_probe FOR SELECT TO authenticated
  USING ((select auth.uid()) = owner_id);
INSERT INTO public.zertainity_ci_probe VALUES
  ('00000000-0000-4000-8000-000000000001', 'synthetic-a'),
  ('00000000-0000-4000-8000-000000000002', 'synthetic-b');
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.zertainity_ci_probe) <> 0 THEN
    RAISE EXCEPTION 'anonymous row leak';
  END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.zertainity_ci_probe) <> 1
     OR NOT EXISTS (SELECT 1 FROM public.zertainity_ci_probe WHERE payload='synthetic-a') THEN
    RAISE EXCEPTION 'authenticated row isolation failed';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
