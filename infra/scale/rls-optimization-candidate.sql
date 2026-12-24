-- Reviewed production policy snapshot. Do not apply until isolated authorization and recovery gates pass.
-- No grants, roles, commands, or predicates change except statement-level auth.uid() evaluation.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='analysis_configurations' AND policyname='Editors can manage analysis configurations' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)' AND with_check IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Editors can manage analysis configurations'; END IF;
END $guard$;
ALTER POLICY "Editors can manage analysis configurations" ON public."analysis_configurations" USING (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission)) WITH CHECK (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='analysis_results' AND policyname='Users can insert their analysis results' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(auth.uid() = user_id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can insert their analysis results'; END IF;
END $guard$;
ALTER POLICY "Users can insert their analysis results" ON public."analysis_results" WITH CHECK (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='analysis_results' AND policyname='Users can read their analysis results' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can read their analysis results'; END IF;
END $guard$;
ALTER POLICY "Users can read their analysis results" ON public."analysis_results" USING (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='audit_log' AND policyname='Owners and admins can view audit logs' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can view audit logs'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can view audit logs" ON public."audit_log" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='career_history' AND policyname='Admins and owners can view all career history' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins and owners can view all career history'; END IF;
END $guard$;
ALTER POLICY "Admins and owners can view all career history" ON public."career_history" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='career_history' AND policyname='Users can insert their own career history' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(auth.uid() = user_id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can insert their own career history'; END IF;
END $guard$;
ALTER POLICY "Users can insert their own career history" ON public."career_history" WITH CHECK (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='career_history' AND policyname='Users can view their own career history' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can view their own career history'; END IF;
END $guard$;
ALTER POLICY "Users can view their own career history" ON public."career_history" USING (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='career_scoring_profiles' AND policyname='Editors can manage career scoring profiles' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)' AND with_check IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Editors can manage career scoring profiles'; END IF;
END $guard$;
ALTER POLICY "Editors can manage career scoring profiles" ON public."career_scoring_profiles" USING (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission)) WITH CHECK (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='careers' AND policyname='Admins can manage careers' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_role(auth.uid(), ''admin''::app_role)' AND with_check IS NOT DISTINCT FROM 'has_role(auth.uid(), ''admin''::app_role)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins can manage careers'; END IF;
END $guard$;
ALTER POLICY "Admins can manage careers" ON public."careers" USING (has_role((SELECT auth.uid()), 'admin'::app_role)) WITH CHECK (has_role((SELECT auth.uid()), 'admin'::app_role));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='careers' AND policyname='Users with edit_careers permission can delete careers' AND cmd='DELETE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users with edit_careers permission can delete careers'; END IF;
END $guard$;
ALTER POLICY "Users with edit_careers permission can delete careers" ON public."careers" USING (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='careers' AND policyname='Users with edit_careers permission can insert careers' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users with edit_careers permission can insert careers'; END IF;
END $guard$;
ALTER POLICY "Users with edit_careers permission can insert careers" ON public."careers" WITH CHECK (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='careers' AND policyname='Users with edit_careers permission can update careers' AND cmd='UPDATE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)' AND with_check IS NOT DISTINCT FROM 'has_permission(auth.uid(), ''edit_careers''::app_permission)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users with edit_careers permission can update careers'; END IF;
END $guard$;
ALTER POLICY "Users with edit_careers permission can update careers" ON public."careers" USING (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission)) WITH CHECK (has_permission((SELECT auth.uid()), 'edit_careers'::app_permission));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='colleges' AND policyname='Owners and admins can delete colleges' AND cmd='DELETE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can delete colleges'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can delete colleges" ON public."colleges" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='colleges' AND policyname='Owners and admins can insert colleges' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can insert colleges'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can insert colleges" ON public."colleges" WITH CHECK ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='colleges' AND policyname='Owners and admins can update colleges' AND cmd='UPDATE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can update colleges'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can update colleges" ON public."colleges" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='exams' AND policyname='Admins can manage exams' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM 'has_role(auth.uid(), ''admin''::app_role)' AND with_check IS NOT DISTINCT FROM 'has_role(auth.uid(), ''admin''::app_role)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins can manage exams'; END IF;
END $guard$;
ALTER POLICY "Admins can manage exams" ON public."exams" USING (has_role((SELECT auth.uid()), 'admin'::app_role)) WITH CHECK (has_role((SELECT auth.uid()), 'admin'::app_role));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='role_permissions' AND policyname='Authenticated users can view role permissions' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() IS NOT NULL)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Authenticated users can view role permissions'; END IF;
END $guard$;
ALTER POLICY "Authenticated users can view role permissions" ON public."role_permissions" USING (((SELECT auth.uid()) IS NOT NULL));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='schools' AND policyname='Owners and admins can delete schools' AND cmd='DELETE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can delete schools'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can delete schools" ON public."schools" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='schools' AND policyname='Owners and admins can insert schools' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can insert schools'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can insert schools" ON public."schools" WITH CHECK ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='schools' AND policyname='Owners and admins can update schools' AND cmd='UPDATE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can update schools'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can update schools" ON public."schools" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='shared_results' AND policyname='Users can delete their own shared results' AND cmd='DELETE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can delete their own shared results'; END IF;
END $guard$;
ALTER POLICY "Users can delete their own shared results" ON public."shared_results" USING (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='site_settings' AND policyname='Allow admin and owner full access to site_settings' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(EXISTS ( SELECT 1
   FROM user_roles
  WHERE ((user_roles.user_id = auth.uid()) AND (user_roles.role = ANY (ARRAY[''admin''::app_role, ''owner''::app_role])))))' AND with_check IS NOT DISTINCT FROM '(EXISTS ( SELECT 1
   FROM user_roles
  WHERE ((user_roles.user_id = auth.uid()) AND (user_roles.role = ANY (ARRAY[''admin''::app_role, ''owner''::app_role])))))') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Allow admin and owner full access to site_settings'; END IF;
END $guard$;
ALTER POLICY "Allow admin and owner full access to site_settings" ON public."site_settings" USING ((EXISTS ( SELECT 1
   FROM user_roles
  WHERE ((user_roles.user_id = (SELECT auth.uid())) AND (user_roles.role = ANY (ARRAY['admin'::app_role, 'owner'::app_role])))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM user_roles
  WHERE ((user_roles.user_id = (SELECT auth.uid())) AND (user_roles.role = ANY (ARRAY['admin'::app_role, 'owner'::app_role]))))));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='suspended_users' AND policyname='Admins and owners can manage suspended users' AND cmd='ALL' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins and owners can manage suspended users'; END IF;
END $guard$;
ALTER POLICY "Admins and owners can manage suspended users" ON public."suspended_users" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role))) WITH CHECK ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='suspended_users' AND policyname='Admins and owners can view suspended users' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins and owners can view suspended users'; END IF;
END $guard$;
ALTER POLICY "Admins and owners can view suspended users" ON public."suspended_users" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_activity_log' AND policyname='Owners and admins can view all activity logs' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Owners and admins can view all activity logs'; END IF;
END $guard$;
ALTER POLICY "Owners and admins can view all activity logs" ON public."user_activity_log" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_activity_log' AND policyname='System can insert activity logs' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(auth.uid() = user_id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'System can insert activity logs'; END IF;
END $guard$;
ALTER POLICY "System can insert activity logs" ON public."user_activity_log" WITH CHECK (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_activity_log' AND policyname='Users can view their own activity logs' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(user_id = auth.uid())' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can view their own activity logs'; END IF;
END $guard$;
ALTER POLICY "Users can view their own activity logs" ON public."user_activity_log" USING ((user_id = (SELECT auth.uid())));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='Admins and owners can view all profiles' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(is_owner(auth.uid()) OR has_role(auth.uid(), ''admin''::app_role))' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Admins and owners can view all profiles'; END IF;
END $guard$;
ALTER POLICY "Admins and owners can view all profiles" ON public."user_profiles" USING ((is_owner((SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='Users can insert their own profile' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(auth.uid() = id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can insert their own profile'; END IF;
END $guard$;
ALTER POLICY "Users can insert their own profile" ON public."user_profiles" WITH CHECK (((SELECT auth.uid()) = id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='Users can update their own profile' AND cmd='UPDATE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = id)' AND with_check IS NOT DISTINCT FROM '(auth.uid() = id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can update their own profile'; END IF;
END $guard$;
ALTER POLICY "Users can update their own profile" ON public."user_profiles" USING (((SELECT auth.uid()) = id)) WITH CHECK (((SELECT auth.uid()) = id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_profiles' AND policyname='Users can view their own profile' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can view their own profile'; END IF;
END $guard$;
ALTER POLICY "Users can view their own profile" ON public."user_profiles" USING (((SELECT auth.uid()) = id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_roles' AND policyname='Users can view their own roles' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can view their own roles'; END IF;
END $guard$;
ALTER POLICY "Users can view their own roles" ON public."user_roles" USING (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_saved_careers' AND policyname='Users can delete their own saved careers' AND cmd='DELETE' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can delete their own saved careers'; END IF;
END $guard$;
ALTER POLICY "Users can delete their own saved careers" ON public."user_saved_careers" USING (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_saved_careers' AND policyname='Users can insert their own saved careers' AND cmd='INSERT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(auth.uid() = user_id)') THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can insert their own saved careers'; END IF;
END $guard$;
ALTER POLICY "Users can insert their own saved careers" ON public."user_saved_careers" WITH CHECK (((SELECT auth.uid()) = user_id));

DO $guard$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_saved_careers' AND policyname='Users can view their own saved careers' AND cmd='SELECT' AND roles::text='{authenticated}' AND permissive='PERMISSIVE' AND qual IS NOT DISTINCT FROM '(auth.uid() = user_id)' AND with_check IS NOT DISTINCT FROM NULL) THEN RAISE EXCEPTION 'Unexpected policy definition: %', 'Users can view their own saved careers'; END IF;
END $guard$;
ALTER POLICY "Users can view their own saved careers" ON public."user_saved_careers" USING (((SELECT auth.uid()) = user_id));

