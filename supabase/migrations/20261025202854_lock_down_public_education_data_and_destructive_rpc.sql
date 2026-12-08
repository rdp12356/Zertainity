-- Applied to Zertainity Supabase project on 2026-10-25 (UTC).
-- Release security remediation; no application rows modified.
-- IMPORTANT: a SECURITY DEFINER function with TRUNCATE ... CASCADE was
-- callable by both anonymous and logged-in users. Protect it from browsers.
REVOKE EXECUTE ON FUNCTION public.clear_educational_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_educational_data() TO service_role;

-- These blanket permissive policies previously made any logged-in student
-- able to mutate or delete public college, school, exam and career records.
-- Dedicated admin/owner policies exist and remain in force.
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.colleges;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.schools;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.exams;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.careers;

-- Replay repair (2026-12-09): production already had these two views, but the
-- preceding tracked migrations did not create them. Reconstruct the observed
-- live definitions only when absent. No previously applied migration is rerun.
-- Restore the columns observed in the hosted schema before building the views.
ALTER TABLE public.colleges ADD COLUMN IF NOT EXISTS last_verified_at timestamptz DEFAULT now();
ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS last_verified_at timestamptz DEFAULT now();

DO $replay$
BEGIN
  IF to_regclass('public.grouped_colleges') IS NULL THEN
    CREATE VIEW public.grouped_colleges WITH (security_invoker = true) AS
      SELECT name, min(id::text)::uuid AS id,
        string_agg(DISTINCT location, ', '::text) AS locations,
        max(rating) AS rating, max(website) AS website, min(rank) AS rank,
        max(last_verified_at) AS last_verified_at, count(*) AS branch_count
      FROM public.colleges GROUP BY name;
    GRANT SELECT ON public.grouped_colleges TO anon, authenticated;
  END IF;
  IF to_regclass('public.grouped_schools') IS NULL THEN
    CREATE VIEW public.grouped_schools WITH (security_invoker = true) AS
      SELECT name, min(id::text)::uuid AS id,
        string_agg(DISTINCT location, ', '::text) AS locations,
        string_agg(DISTINCT board, ', '::text) AS boards,
        max(rating) AS rating, min(fee_range) AS fee_range, min(website) AS website,
        max(last_verified_at) AS last_verified_at, count(*) AS branch_count
      FROM public.schools GROUP BY name;
    GRANT SELECT ON public.grouped_schools TO anon, authenticated;
  END IF;
END
$replay$;

-- Grouped public views must honor table RLS rather than view-owner privileges.
ALTER VIEW public.grouped_colleges SET (security_invoker = true);
ALTER VIEW public.grouped_schools SET (security_invoker = true);
