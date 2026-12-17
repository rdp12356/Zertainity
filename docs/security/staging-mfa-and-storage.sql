-- STAGING CANDIDATE ONLY. Do not run in production before privileged users enroll,
-- validate AAL2 sessions, and complete a recovery drill. Apply as a reviewed migration.
begin;
-- Restrictive policies are ANDed with existing permissive authorization policies.
-- They do not grant new privileges. Service-role callers still require their own checks.
do $$
declare t text;
begin
  foreach t in array array['user_roles','role_permissions','suspended_users','site_settings','analysis_configurations','career_scoring_profiles','careers','colleges','schools','exams'] loop
    execute format('drop policy if exists require_aal2_insert on public.%I',t);
    execute format('drop policy if exists require_aal2_update on public.%I',t);
    execute format('drop policy if exists require_aal2_delete on public.%I',t);
    execute format('create policy require_aal2_insert on public.%I as restrictive for insert to authenticated with check ((select auth.jwt()->>''aal'') = ''aal2'')',t);
    execute format('create policy require_aal2_update on public.%I as restrictive for update to authenticated using ((select auth.jwt()->>''aal'') = ''aal2'') with check ((select auth.jwt()->>''aal'') = ''aal2'')',t);
    execute format('create policy require_aal2_delete on public.%I as restrictive for delete to authenticated using ((select auth.jwt()->>''aal'') = ''aal2'')',t);
  end loop;
end $$;
-- Keep user-owned access to personal data. Require AAL2 when reading another user's rows.
drop policy if exists require_aal2_cross_account on public.user_profiles;
create policy require_aal2_cross_account on public.user_profiles as restrictive for select to authenticated
using (id=(select auth.uid()) or (select auth.jwt()->>'aal')='aal2');
drop policy if exists require_aal2_cross_account on public.career_history;
create policy require_aal2_cross_account on public.career_history as restrictive for select to authenticated
using (user_id=(select auth.uid()) or (select auth.jwt()->>'aal')='aal2');
drop policy if exists require_aal2_cross_account on public.shared_results;
create policy require_aal2_cross_account on public.shared_results as restrictive for select to authenticated
using (user_id=(select auth.uid()) or (select auth.jwt()->>'aal')='aal2');
drop policy if exists require_aal2_audit_read on public.audit_log;
create policy require_aal2_audit_read on public.audit_log as restrictive for select to authenticated
using ((select auth.jwt()->>'aal')='aal2');
drop policy if exists require_aal2_cross_account on public.user_activity_log;
create policy require_aal2_cross_account on public.user_activity_log as restrictive for select to authenticated
using (user_id=(select auth.uid()) or (select auth.jwt()->>'aal')='aal2');
-- Configure import-files as private using the Supabase Storage updateBucket API or Dashboard,
-- after verifying signed URL/authenticated reads. Do not mutate Storage metadata directly via SQL.
commit;
