-- Restrict assessment result discovery to link holders and authorized owners.
-- The frontend now uses public.get_shared_result_by_slug(p_slug) for public links.
DROP POLICY IF EXISTS "Anyone can view shared results" ON public.shared_results;
CREATE POLICY "Users can view their own shared results"
  ON public.shared_results FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
CREATE POLICY "Admins can view shared results"
  ON public.shared_results FOR SELECT TO authenticated
  USING (public.is_owner((select auth.uid())) OR public.has_role((select auth.uid()), 'admin'::public.app_role));
REVOKE SELECT ON public.shared_results FROM anon;

