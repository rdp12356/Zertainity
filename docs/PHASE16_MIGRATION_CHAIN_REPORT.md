# Zertainity — Phase 16 Migration Chain & Clean-Install Report

**Scope**: Complete chronological inventory and dependency analysis of `supabase/migrations/` (`20251020091955` through `20261128200000`), including promotion verification of the 10 recovered October 2026 production migrations.  
**Execution Status on Real PostgreSQL**: **`NOT TESTED — ENVIRONMENT UNAVAILABLE`** (`docker`, `psql`, `pg_ctl`, `initdb`, `postgres` unavailable locally; clean-install validation on a live PostgreSQL 17 instance remains pending).

---

## 1. October Migration Packaging & SHA-256 Verification

- **9 of 10** recovered October migrations were copied byte-identically from `docs/recovered-migrations-202610/` into `supabase/migrations/` with matching SHA-256 digests.
- **1 migration retained outside `supabase/migrations/`** (`20261025202854_lock_down_public_education_data_and_destructive_rpc.sql`):
  - **Blocker**: Executes `ALTER VIEW public.grouped_colleges SET (security_invoker = true);` and `ALTER VIEW public.grouped_schools SET (security_invoker = true);`, but neither `grouped_colleges` nor `grouped_schools` is created by any earlier migration in `202510*`–`202608*`. Executing it against a blank database would fail with `relation "public.grouped_colleges" does not exist`.
  - **Live Production View Definitions (read-only `pg_views`, for owner review before prerequisite packaging)**:
    - `grouped_colleges`: `SELECT name, (min((id)::text))::uuid AS id, string_agg(DISTINCT location, ', '::text) AS locations, max(rating) AS rating, max(website) AS website, min(rank) AS rank, max(last_verified_at) AS last_verified_at, count(*) AS branch_count FROM colleges GROUP BY name;`
    - `grouped_schools`: `SELECT name, (min((id)::text))::uuid AS id, string_agg(DISTINCT location, ', '::text) AS locations, string_agg(DISTINCT board, ', '::text) AS boards, max(rating) AS rating, min(fee_range) AS fee_range, min(website) AS website, max(last_verified_at) AS last_verified_at, count(*) AS branch_count FROM schools GROUP BY name;`

---

## 2. Full Chronological Migration Inventory (42 Executable Files + 1 Retained)

| # | Version | File Name | Origin / Classification | Clean-Install Notes & Dependencies | Status |
|---|---|---|---|---|---|
| 1 | `20251020091955` | `4e8783c3-1e86-423f-89df-c0c86200ccc1.sql` | Original repo baseline | Requires Supabase `auth.users`; creates enums/base tables | `STATICALLY REVIEWED` |
| 2 | `20251105041501` | `8f17b1fe-fcad-4f28-8822-6c16e8bc009a.sql` | Original repo baseline | Adds admin roles/policies | `STATICALLY REVIEWED` |
| 3 | `20251105041739` | `9b7735b3-7b64-4e87-8160-2e361860acea.sql` | Original repo baseline | Adds `get_all_users_with_roles()` (`auth.users`) | `STATICALLY REVIEWED` |
| 4 | `20251106194721` | `80e52d84-558d-4a3c-99d3-aac2d3e0b463.sql` | Original repo baseline | `user_roles`, `has_role()` | `STATICALLY REVIEWED` |
| 5 | `20251106195953` | `591a280e-097c-4118-9b89-22ffdb552082.sql` | Original repo baseline | Role adjustments | `STATICALLY REVIEWED` |
| 6 | `20251106200023` | `9b51d36b-345a-4613-819d-34c4efa2d4c9.sql` | Original repo baseline | `is_owner()`, bootstrap policy (later dropped in Oct) | `STATICALLY REVIEWED` |
| 7 | `20251107191625` | `ad30aae6-7e0b-4452-bf7c-3f79cd0754de.sql` | Original repo baseline | `user_activity_log`, `log_user_activity()` | `STATICALLY REVIEWED` |
| 8 | `20251108062159` | `14666510-c730-4c39-8a5c-5e7e33ce45f9.sql` | Original repo baseline | `audit_log` (`ON DELETE SET NULL` FKs) | `STATICALLY REVIEWED` |
| 9 | `20251109074046` | `942f815d-be09-4557-9bf4-71fc747f8f80.sql` | Original repo baseline | `suspended_users`, `app_permission`, `user_profiles`, `auth.users` trigger | `STATICALLY REVIEWED` |
| 10 | `20260201123600` | `5e9c7eaa-d539-4285-9616-0103c33572dd.sql` | Original repo baseline | Schema update | `STATICALLY REVIEWED` |
| 11 | `20260219180453` | `9e99b1b0-7518-479f-b2b1-20618d3d86d0.sql` | Original repo baseline | `career_history` (no FK initially) | `STATICALLY REVIEWED` |
| 12 | `20260220121607` | `28f7bedd-7aa8-4a2b-978a-355d5037b64d.sql` | Original repo baseline | Adds `user_profiles.display_name` | `STATICALLY REVIEWED` |
| 13 | `20260409000001` | `shared_results.sql` | Original repo baseline | `shared_results` (`ON DELETE SET NULL`) | `STATICALLY REVIEWED` |
| 14 | `20260422000000` | `default_permissions.sql` | Original repo baseline | Default permission seeds | `STATICALLY REVIEWED` |
| 15 | `20260423000000` | `seed_data.sql` | Original repo baseline | Education seed data (`colleges`, `schools`) | `STATICALLY REVIEWED` |
| 16 | `20260423000001` | `exams_data.sql` | Original repo baseline | `exams` table & seeds | `STATICALLY REVIEWED` |
| 17 | `20260423000002` | `create_careers_table.sql` | Original repo baseline | `careers` (`id uuid`) | `STATICALLY REVIEWED` |
| 18 | `20260423173806` | `add_missing_exam_columns_and_revamp_permission.sql` | Original repo baseline | `exams` columns + `revamp_admin` | `STATICALLY REVIEWED` |
| 19 | `20260424064201` | `create_site_settings_table.sql` | Original repo baseline | `site_settings` (`updated_by`), `update_updated_at_column()` | `STATICALLY REVIEWED` |
| 20 | `20260425042336` | `add_search_indexes_v2.sql` | Original repo baseline | `CREATE EXTENSION IF NOT EXISTS pg_trgm;` + GIN/btree indexes | `STATICALLY REVIEWED` |
| 21 | `20260425045016` | `enhance_data_schema_v2.sql` | Original repo baseline | Schema enhancements (`IF NOT EXISTS site_settings` no-op) | `STATICALLY REVIEWED` |
| 22 | `20260425130314` | `add_storage_monitoring_rpc.sql` | Original repo baseline | Defines `get_db_size()` & `clear_educational_data()` | `STATICALLY REVIEWED` |
| 23 | `20260425131050` | `fix_exams_unique_constraint.sql` | Original repo baseline | `exams` unique constraint | `STATICALLY REVIEWED` |
| 24 | `20260425161801` | `clean_and_seed_verified_data.sql` | Original repo baseline | Verified catalog seeds | `STATICALLY REVIEWED` |
| 25 | `20260521000001` | `add_impersonations_and_content_reviews.sql` | Original repo baseline | `impersonations` (`NOT NULL`, no FK), `content_reviews` | `STATICALLY REVIEWED` |
| 26 | `20260731000000` | `create_careers_table.sql` | Original repo baseline | `IF NOT EXISTS` (preserves `careers` UUID schema), sets RLS + realtime | `STATICALLY REVIEWED` |
| 27 | `20260731080033` | `create_user_saved_careers_table.sql` | Original repo baseline | `user_saved_careers` (`ON DELETE CASCADE`) | `STATICALLY REVIEWED` |
| 28 | `20260731090123` | `enable_realtime_sync.sql` | Original repo baseline | Adds `supabase_realtime` publication tables (assumes publication exists) | `STATICALLY REVIEWED` |
| 29 | `20260811000000` | `add_analysis_engine_v1.sql` | Original repo baseline | `analysis_configurations`, `career_scoring_profiles`, `analysis_results` | `STATICALLY REVIEWED` |
| 30 | `20260821000000` | `harden_rls_and_rpc_access.sql` | Original repo baseline | `FORCE RLS` on `impersonations`/`content_reviews`; guards `get_users_with_roles()` | `STATICALLY REVIEWED` |
| *(Held)* | `20261025202854` | `lock_down_public_education_data_and_destructive_rpc.sql` | `EXACT SOURCE RECOVERED` (Retained in `docs/recovered-migrations-202610/`) | **Blocker on blank DB**: `ALTER VIEW grouped_colleges`/`grouped_schools` fail unless views exist | `BLOCKED ON CLEAN DB` |
| 31 | `20261025203644` | `create_token_scoped_shared_assessment_rpc.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Creates `get_shared_result_by_slug()` on `shared_results` | `PROMOTED` |
| 32 | `20261025203827` | `lock_down_audit_activity_and_size_rpcs.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Locks down `log_user_activity`, `get_db_size`, `audit_log` | `PROMOTED` |
| 33 | `20261025204316` | `restrict_shared_assessment_enumeration.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Tightens `shared_results` RLS & revokes `anon` `SELECT` | `PROMOTED` |
| 34 | `20261026123759` | `lock_admin_bootstrap_and_private_saved_careers.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Requires Supabase platform `public.rls_auto_enable()` on clean DB | `PROMOTED (SUPABASE ENV)` |
| 35 | `20261026130151` | `limit_privileged_role_changes_and_harden_function_paths.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Hardens `is_owner`/`has_role`/`has_permission`, `user_roles`, `role_permissions` | `PROMOTED` |
| 36 | `20261026143602` | `durable_ai_api_rate_limits.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Creates `api_request_limits` + `consume_ai_quota()` (distinct from Nov `rate_limit_log`) | `PROMOTED` |
| 37 | `20261026144606` | `limit_public_settings_and_historic_share_names.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Masks historic share `display_name` & restricts `site_settings` public SELECT | `PROMOTED` |
| 38 | `20261026175525` | `verified_studio_admin_entitlements.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Creates `admin_email_entitlements` + `auth.users` trigger (empty backfill on blank DB) | `PROMOTED` |
| 39 | `20261027051607` | `handoff_remediation_20261027.sql` | `EXACT SOURCE RECOVERED` (SHA-256 verified) | Creates `owner_replace_user_role` + `admin_update_profile_audited`; revokes `TRUNCATE`/`REFERENCES`/`TRIGGER` | `PROMOTED` |
| 40 | `20261128000000` | `harden_storage_monitoring_rpcs.sql` | Phase 5–16 security hardening | Drops `clear_educational_data()`; hardens `get_db_size()` (`authenticated` only after Task 2 fix) | `REPAIRED IN PHASE 16` |
| 41 | `20261128100000` | `distributed_rate_limiting.sql` | Phase 6 security hardening | Creates `rate_limit_log` (`FORCE RLS`), `check_rate_limit()`, `cleanup_rate_limit_log()` (`service_role` only) | `STATICALLY REVIEWED` |
| 42 | `20261128200000` | `fix_fk_cascades_for_account_deletion.sql` | Phase 6/13 repair | Idempotent `pg_catalog` FK cascades (`SET NULL` / `CASCADE` + `impersonations` nullable) | `STATICALLY REVIEWED` |

---

## 3. Clean-Install Requirements Summary (Task 7)

1. **Managed Schemas Required**: Clean install requires Supabase-managed schemas/roles/publications (`auth.users`, `supabase_realtime` publication, `anon`/`authenticated`/`service_role`, and `public.rls_auto_enable()` for `20261026123759`). Plain vanilla Docker `postgres:17` requires a test stub for those platform primitives (`supabase db start` via Supabase CLI provides them natively once Docker is installed).
2. **`20261025202854` Prerequisite**: Approve adding the missing `grouped_colleges` and `grouped_schools` `CREATE OR REPLACE VIEW` statements before promoting `20261025202854` into `supabase/migrations/`.
3. **Storage Buckets**: Production bucket `import-files` (`public: true`, no `file_size_limit`) has no creation migration in `supabase/migrations/` and appears created out-of-band; ensure it is provisioned or excluded on staging if unused.


---

## Phase 17 Addendum (2026-11-29)

- **Resolved `20261025202854` Blocker:** Live read-only catalog inspection (`pg_attribute` + `pg_get_viewdef`) verified that production `grouped_colleges` and `grouped_schools` depend on `last_verified_at` columns added out-of-band to `public.colleges` and `public.schools`. Added prerequisite migration `20261025202700_create_grouped_education_views.sql` (`SHA256: DE3AF4C041E805C642EBFFF00AEB2E6C04C75A4393A8ED89A3E402A5713057CB`) and promoted `20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` (`SHA256: 2FC9C0E074912B0B4079CCF671A834AEACAE61AC3869DF85EDC78849994A94F8`) byte-identically into `supabase/migrations/`.
- **Updated Local Count:** `44` executable migrations in `supabase/migrations/` (all `10/10` recovered October migrations promoted).
- **Additional Out-of-Band Parity Notes:** `public.careers.last_verified_at`, `public.exams.last_verified_at`, and `public.careers.id` (`text` locally via `20260423000002` vs `uuid` in production) are cataloged in [PHASE17_CLEAN_INSTALL_REPORT.md](./PHASE17_CLEAN_INSTALL_REPORT.md) and [PHASE17_OWNER_DECISIONS.md](./PHASE17_OWNER_DECISIONS.md).
