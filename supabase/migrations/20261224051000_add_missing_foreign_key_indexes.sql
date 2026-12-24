SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
CREATE INDEX IF NOT EXISTS analysis_configurations_created_by_idx ON public.analysis_configurations (created_by);
CREATE INDEX IF NOT EXISTS shared_results_user_id_idx ON public.shared_results (user_id);
CREATE INDEX IF NOT EXISTS site_settings_updated_by_idx ON public.site_settings (updated_by);
CREATE INDEX IF NOT EXISTS suspended_users_suspended_by_idx ON public.suspended_users (suspended_by);
