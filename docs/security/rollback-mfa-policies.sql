-- Roll back only the staged restrictive MFA policies; do not broaden existing policies.
begin;
do $$
declare t text;
begin
  foreach t in array array['user_roles','role_permissions','suspended_users','site_settings','analysis_configurations','career_scoring_profiles','careers','colleges','schools','exams'] loop
    execute format('drop policy if exists require_aal2_insert on public.%I',t);
    execute format('drop policy if exists require_aal2_update on public.%I',t);
    execute format('drop policy if exists require_aal2_delete on public.%I',t);
  end loop;
  foreach t in array array['user_profiles','career_history','shared_results','user_activity_log'] loop
    execute format('drop policy if exists require_aal2_cross_account on public.%I',t);
  end loop;
end $$;
drop policy if exists require_aal2_audit_read on public.audit_log;
commit;
