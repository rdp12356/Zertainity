-- Release security remediation. No student rows are changed or deleted.
-- Remove a destructive SECURITY DEFINER RPC from all browser roles.
REVOKE EXECUTE ON FUNCTION public.clear_educational_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_educational_data() TO service_role;

-- Permissive ALL policies allowed ANY logged-in user to edit/delete shared education data.
-- Separate admin/owner mutation policies already exist on schools and colleges;
-- exams/careers have their own named admin policies.
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.colleges;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.schools;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.exams;
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public.careers;

-- Apply underlying table RLS when the public grouped views are queried.
ALTER VIEW public.grouped_colleges SET (security_invoker = true);
ALTER VIEW public.grouped_schools SET (security_invoker = true);

