# Zertainity — Phase 17 Migration Chain & Dependency Matrix

**Total Executable Local Migrations:** `44` (`20251020091955` through `20261128200000`)  
**PostgreSQL Live Execution Status:** **`NOT TESTED — ENVIRONMENT UNAVAILABLE`**  
**Note:** Complete baseline verification recorded outside the repository in Phase 17 scratch evidence (`migration-hashes.csv`).

---

## 1. Clean-Install External & Platform Dependency Matrix

| Dependency | Object(s) | Classification | Consumer Migration(s) | Clean-Install Impact & Handling |
|---|---|---|---|---|
| Supabase Auth schema | `auth.users`, `auth.uid()`, `auth.role()` | `SUPABASE PLATFORM PROVIDED` | `20251020091955`..`20261128200000` | Native on Supabase Cloud & `supabase db reset`; requires stub in vanilla `postgres:17` Docker |
| Supabase Postgres roles | `anon`, `authenticated`, `service_role` | `SUPABASE PLATFORM PROVIDED` | `20251020091955`..`20261128200000` | Native on Supabase Cloud & local CLI stack |
| Supabase RLS event trigger fn | `public.rls_auto_enable()` (`ensure_rls` event trigger) | `SUPABASE PLATFORM PROVIDED` | `20261026123759` (`REVOKE EXECUTE`) | Native on Supabase Cloud & local CLI stack; fails on plain Docker `postgres:17` unless stubbed |
| Supabase Realtime publication | `PUBLICATION supabase_realtime` | `SUPABASE PLATFORM PROVIDED` | `20260423000002`, `20260731000000`, `20260731080033`, `20260731090123` | Native on Supabase Cloud & local CLI stack; absent in bare Docker |
| `pg_trgm` extension | `CREATE EXTENSION IF NOT EXISTS pg_trgm` | `LOCAL MIGRATION CREATED` (Supabase Postgres built-in) | `20260425042336` | Succeeds cleanly on Supabase Cloud & Postgres 17 |
| Prerequisite views & columns | `public.colleges.last_verified_at`, `public.schools.last_verified_at`, `public.grouped_colleges`, `public.grouped_schools` | `EXPLICIT STAGING PREREQUISITE` -> Resolved in `20261025202700` | `20261025202854` (`ALTER VIEW ... SET (security_invoker = true)`) | Created by `20261025202700_create_grouped_education_views.sql` immediately prior to `20261025202854` |
| Storage bucket `import-files` | `storage.buckets` (`id='import-files'`, `public=true`) | `PRODUCTION-ONLY / UNRESOLVED` | Not in SQL migrations | Provision manually on staging if CSV/import UI workflows are tested (consider private + size limit) |
| Extra audit timestamp columns | `public.careers.last_verified_at`, `public.exams.last_verified_at` | `PRODUCTION-ONLY / UNRESOLVED` | Out-of-band on prod; zero code/migration refs | Decide whether to capture in a forward migration; zero clean-install impact today |
| `public.careers.id` type (`text` vs `uuid`) | `20260423000002` (`text`) vs `20260731000000` (`uuid`) | `PRODUCTION-ONLY / UNRESOLVED` | `20260423000002` creates `text` first on blank DB; prod uses `uuid` | No FK dependency fails clean install; forward-align on staging if UUID identity assumed |
| Extra production extensions | `pg_stat_statements 1.11`, `pgcrypto 1.3`, `supabase_vault 0.3.1`, `uuid-ossp 1.1` | `NOT REQUIRED` (Platform default / unused by local DDL) | Local migrations use Postgres built-in `gen_random_uuid()` | Present by default on Supabase projects |

---

## 2. Recovered October Migrations Parity & Security Audit (All 10 Files)

All 10 files in `docs/recovered-migrations-202610/` have now been verified byte-for-byte against their executable counterparts in `supabase/migrations/`. Zero migrations contain secrets or user/student PII (`20261026175525` seeds the static Studio owner-email allow-list inside private RLS-locked `admin_email_entitlements`).

| Migration | Original recovered | Local executable | Hash match | Dependencies | Clean-install status |
|---|---|---|---|---|---|
| `20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` | Yes (`docs/recovered-migrations-202610/`) | Yes (`supabase/migrations/`) | **True** (`2FC9C0E0...4A94F8`, 1,059 B) | `20251020091955`, `20260423000001`, `20260423000002`, `20260425130314`, **`20261025202700`** (`grouped_colleges`/`grouped_schools`) | **`STATICALLY REVIEWED`** (prereq `20261025202700` added; drops permissive `ALL` policies; superseded RPC grant dropped later in `20261128000000`) |
| `20261025203644_create_token_scoped_shared_assessment_rpc.sql` | Yes | Yes | **True** (`AF640DC8...20236E`, 939 B) | `20260409000001` (`public.shared_results`) | **`STATICALLY REVIEWED`** (`SECURITY DEFINER`, `SET search_path = ''`, slug regex `^[a-z0-9]{12}$`) |
| `20261025203827_lock_down_audit_activity_and_size_rpcs.sql` | Yes | Yes | **True** (`6861C0A0...0909FB9E`, 671 B) | `20251107191625`, `20251108062159`, `20260425130314` | **`STATICALLY REVIEWED`** (`get_db_size` / `audit_log` later further refined cleanly by `20261128000000`) |
| `20261025204316_restrict_shared_assessment_enumeration.sql` | Yes | Yes | **True** (`BF54F511...030911`, 667 B) | `20251106194721`, `20251106200023`, `20260409000001` | **`STATICALLY REVIEWED`** (revokes `anon` `SELECT` on `shared_results`; scopes `SELECT` to owner/admins) |
| `20261026123759_lock_admin_bootstrap_and_private_saved_careers.sql` | Yes | Yes | **True** (`7B83145A...FF6343`, 1,335 B) | `20251105041739`, `20251106194721`, `20251106200023`, `20251109074046`, `20260731080033`, **`public.rls_auto_enable()`** | **`STATICALLY REVIEWED`** (requires Supabase platform `public.rls_auto_enable()` on clean install) |
| `20261026130151_limit_privileged_role_changes_and_harden_function_paths.sql` | Yes | Yes | **True** (`F3D2DEB2...7E1AA8`, 2,908 B) | `20251106194721`, `20251106195953`, `20251106200023`, `20251109074046`, `20260424064201`, `20260425130314` | **`STATICALLY REVIEWED`** (caps admin role management to `user`/`editor`/`manager`; hardens `search_path`; `clear_educational_data` ref valid pre-`20261128000000`) |
| `20261026143602_durable_ai_api_rate_limits.sql` | Yes | Yes | **True** (`E465C10F...F0E04`, 1,959 B) | None (`CREATE TABLE IF NOT EXISTS`) | **`STATICALLY REVIEWED`** (safe alongside Nov `20261128100000` `rate_limit_log`) |
| `20261026144606_limit_public_settings_and_historic_share_names.sql` | Yes | Yes | **True** (`887FD307...3E66E`, 1,291 B) | `20260409000001`, `20260424064201`, `20261025203644` | **`STATICALLY REVIEWED`** (masks `display_name` as `NULL::text`; allow-lists public `site_settings` keys) |
| `20261026175525_verified_studio_admin_entitlements.sql` | Yes | Yes | **True** (`A1289687...65B25`, 2,287 B) | `auth.users`, `20251106195953` (`owner` enum value), `20251106194721` | **`STATICALLY REVIEWED`** (empty backfill on fresh DB; auto-grants on verified owner email signup/update) |
| `20261027051607_handoff_remediation_20261027.sql` | Yes | Yes | **True** (`43CE5A3E...30C00`, 6,078 B) | `20251106194721`, `20251108062159`, `20251109074046`, `20260220121607`, `20260409000001`, `20260423000002` | **`STATICALLY REVIEWED`** (creates `owner_replace_user_role` & `admin_update_profile_audited` used by `update-user-profile`) |

---

## 3. Complete Chronological Executable Chain (`44` Files)

1. `20251020091955_4e8783c3-1e86-423f-89df-c0c86200ccc1.sql` — Base `colleges`, `schools`, `app_role`, `user_roles`, `has_role()` (`SUPABASE PLATFORM PROVIDED` `auth.users`)
2. `20251105041501_8f17b1fe-fcad-4f28-8822-6c16e8bc009a.sql` — Admin `user_roles` policies
3. `20251105041739_9b7735b3-7b64-4e87-8160-2e361860acea.sql` — `get_all_users_with_roles()` (`auth.users`)
4. `20251106194721_80e52d84-558d-4a3c-99d3-aac2d3e0b463.sql` — Idempotent `user_roles`, `get_users_with_roles()`
5. `20251106195953_591a280e-097c-4118-9b89-22ffdb552082.sql` — `app_role` values `editor`, `manager`, `owner`
6. `20251106200023_9b51d36b-345a-4613-819d-34c4efa2d4c9.sql` — `is_owner()`, owner policies
7. `20251107191625_ad30aae6-7e0b-4452-bf7c-3f79cd0754de.sql` — `user_activity_log`, `log_user_activity()`
8. `20251108062159_14666510-c730-4c39-8a5c-5e7e33ce45f9.sql` — `audit_log`
9. `20251109074046_942f815d-be09-4557-9bf4-71fc747f8f80.sql` — `suspended_users`, `app_permission`, `role_permissions`, `user_profiles`, `handle_new_user_profile()`, `has_permission()`
10. `20260201123600_5e9c7eaa-d539-4285-9616-0103c33572dd.sql` — Schema update
11. `20260219180453_9e99b1b0-7518-479f-b2b1-20618d3d86d0.sql` — `career_history`
12. `20260220121607_28f7bedd-7aa8-4a2b-978a-355d5037b64d.sql` — `user_profiles.display_name`
13. `20260409000001_shared_results.sql` — `shared_results`
14. `20260422000000_default_permissions.sql` — `role_permissions` seed data
15. `20260423000000_seed_data.sql` — `colleges` & `schools` seed data
16. `20260423000001_exams_data.sql` — `exams` table & seeds
17. `20260423000002_create_careers_table.sql` — `careers` (`id text` locally vs `uuid` in prod), `supabase_realtime`
18. `20260423173806_add_missing_exam_columns_and_revamp_permission.sql` — `exams` columns (`last_verified_on`, etc.)
19. `20260424064201_create_site_settings_table.sql` — `site_settings`, `update_updated_at_column()`
20. `20260425042336_add_search_indexes_v2.sql` — `pg_trgm` extension & indexes
21. `20260425045016_enhance_data_schema_v2.sql` — `careers`/`colleges`/`schools` columns (`rank`, `rating`, `website`, `fee_range`, etc.)
22. `20260425130314_add_storage_monitoring_rpc.sql` — Initial `get_db_size()`, `clear_educational_data()`
23. `20260425131050_fix_exams_unique_constraint.sql` — `exams_name_key`
24. `20260425161801_clean_and_seed_verified_data.sql` — Verified catalog seeds
25. `20260521000001_add_impersonations_and_content_reviews.sql` — `impersonations`, `content_reviews`
26. `20260731000000_create_careers_table.sql` — Idempotent `careers` (`IF NOT EXISTS`), RLS & `supabase_realtime`
27. `20260731080033_create_user_saved_careers_table.sql` — `user_saved_careers`, `supabase_realtime`
28. `20260731090123_enable_realtime_sync.sql` — `supabase_realtime` publication (`user_saved_careers`, `user_profiles`)
29. `20260811000000_add_analysis_engine_v1.sql` — `analysis_configurations`, `career_scoring_profiles`, `analysis_results`
30. `20260821000000_harden_rls_and_rpc_access.sql` — `FORCE RLS` (`impersonations`, `content_reviews`); hardened `get_users_with_roles()`
31. `20261025202700_create_grouped_education_views.sql` — **Phase 17 Prerequisite**: `colleges.last_verified_at`, `schools.last_verified_at`, `grouped_colleges`, `grouped_schools` (`security_invoker = true`)
32. `20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` — **Promoted (#1 of 10)**
33. `20261025203644_create_token_scoped_shared_assessment_rpc.sql` — **Promoted (#2 of 10)**
34. `20261025203827_lock_down_audit_activity_and_size_rpcs.sql` — **Promoted (#3 of 10)**
35. `20261025204316_restrict_shared_assessment_enumeration.sql` — **Promoted (#4 of 10)**
36. `20261026123759_lock_admin_bootstrap_and_private_saved_careers.sql` — **Promoted (#5 of 10)**
37. `20261026130151_limit_privileged_role_changes_and_harden_function_paths.sql` — **Promoted (#6 of 10)**
38. `20261026143602_durable_ai_api_rate_limits.sql` — **Promoted (#7 of 10)**
39. `20261026144606_limit_public_settings_and_historic_share_names.sql` — **Promoted (#8 of 10)**
40. `20261026175525_verified_studio_admin_entitlements.sql` — **Promoted (#9 of 10)**
41. `20261027051607_handoff_remediation_20261027.sql` — **Promoted (#10 of 10)**
42. `20261128000000_harden_storage_monitoring_rpcs.sql` — Drops `clear_educational_data()`; restricts `get_db_size()` (`authenticated` only)
43. `20261128100000_distributed_rate_limiting.sql` — `rate_limit_log`, `check_rate_limit()`, `cleanup_rate_limit_log()`
44. `20261128200000_fix_fk_cascades_for_account_deletion.sql` — Idempotent `auth.users` FK cascades (7 constraints)
