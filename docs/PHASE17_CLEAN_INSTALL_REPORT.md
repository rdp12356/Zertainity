# Zertainity — Phase 17 Clean-Install Migration Completion & Database Review

**Execution Status on Real PostgreSQL:** **`NOT TESTED — ENVIRONMENT UNAVAILABLE`** (`docker`, `psql`, `pg_ctl`, `initdb`, `postgres` all `NOT_FOUND` on host)  
**Static Clean-Install Readiness:** **44 executable SQL migrations** (`20251020091955` through `20261128200000`)  
**Scope:** Resolves the held 10th October migration (`20261025202854`), audits every dependency from `20251020091955` to `20261128200000`, verifies all `20261128*` hardening migrations, and defines the isolated PostgreSQL 17 validation protocol.

---

## 1. Resolution of Held October Migration (`20261025202854`)

### 1.1 Root Cause of Prior Blocker
`docs/recovered-migrations-202610/20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` executes:
```sql
ALTER VIEW public.grouped_colleges SET (security_invoker = true);
ALTER VIEW public.grouped_schools SET (security_invoker = true);
```
Inspecting production `lsnhzyknfuufscnpixve` (`pg_attribute`, `pg_get_viewdef`, `pg_class.relacl`, `pg_depend`, `pg_policies`) established **two missing prerequisites** from `202510*`–`202608*`:
1. Both views (`public.grouped_colleges` and `public.grouped_schools`) were created out-of-band in production without a migration file.
2. Both views aggregate `max(last_verified_at) AS last_verified_at`, and `last_verified_at` (`timestamp with time zone NULL DEFAULT now()`) on `public.colleges` and `public.schools` was also added out-of-band in production (absent from all `202510*`–`202608*` local migrations).

### 1.2 Seven-Point Verification Summary (`grouped_colleges` & `grouped_schools`)
1. **Local reconstruction:** Could not succeed from pre-Phase 17 migrations alone due to missing `last_verified_at` columns and missing `CREATE VIEW` DDL; safely reconstructed from read-only production catalog inspection (`pg_get_viewdef` + `pg_attribute`).
2. **External dependencies:** References only `public.colleges` and `public.schools` plus their `last_verified_at` columns. Zero custom extensions, helper functions, or non-`public` schemas are referenced.
3. **Output columns & types (exact production parity):**
   - `public.grouped_colleges`: `name text`, `id uuid` (`(min(id::text))::uuid`), `locations text`, `rating numeric`, `website text`, `rank text`, `last_verified_at timestamp with time zone`, `branch_count bigint`.
   - `public.grouped_schools`: `name text`, `id uuid` (`(min(id::text))::uuid`), `locations text`, `boards text`, `rating numeric`, `fee_range text`, `website text`, `last_verified_at timestamp with time zone`, `branch_count bigint`.
4. **`security_invoker = true` compatibility:** Both base tables have RLS enabled (`Anyone can view colleges` / `Anyone can view schools` `FOR SELECT USING (true)`; owner/admin-only `INSERT`/`UPDATE`/`DELETE`). Setting `WITH (security_invoker = true)` enforces underlying caller RLS safely while keeping `20261025202854`'s `ALTER VIEW ... SET (security_invoker = true)` idempotent.
5. **View grants:** Explicit `REVOKE ALL ON public.grouped_colleges, public.grouped_schools FROM PUBLIC; GRANT SELECT ON ... TO anon, authenticated, service_role;` maintains public read access without spurious write grants.
6. **Dependent breakage:** `pg_depend` confirms zero dependent DB objects; codebase search across `src/` and `supabase/functions/` confirms zero callers currently query `grouped_colleges` or `grouped_schools`.
7. **Data exposure:** Exposes only public institutional directory metadata (`name`, `locations`, `boards`, `rating`, `website`, `rank`, `fee_range`, `last_verified_at`, `branch_count`). Zero PII.

### 1.3 Prerequisite Migration & Promotion
- **Created:** [20261025202700_create_grouped_education_views.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261025202700_create_grouped_education_views.sql) (`3,248` bytes, `SHA256: DE3AF4C041E805C642EBFFF00AEB2E6C04C75A4393A8ED89A3E402A5713057CB`). No version collision locally or remotely (`20260821000000` -> `20261025202700` -> `20261025202854`).
- **Promoted:** Byte-identical copy of `20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` placed into `supabase/migrations/` (`1,059` bytes, `SHA256: 2FC9C0E074912B0B4079CCF671A834AEACAE61AC3869DF85EDC78849994A94F8`, hash verified identical to `docs/recovered-migrations-202610/`).
- **Production Reconciliation Note:** `20261025202700` has **NOT** been applied to production (`lsnhzyknfuufscnpixve`), where these views/columns already exist out-of-band. When later synchronizing production's `supabase_migrations.schema_migrations` table (outside Phase 17 scope), `20261025202700` should be recorded via `supabase migration repair --status applied 20261025202700` rather than re-running view creation blindly.

---

## 2. Clean-Install Schema Parity Findings Beyond Views

Live read-only column comparison (`pg_attribute` on `lsnhzyknfuufscnpixve`) vs. local DDL surfaced three additional historical drifts to note explicitly (`PRODUCTION-ONLY / UNRESOLVED`, left untouched in `20261025202700` to avoid modifying unrelated tables):
1. **`public.careers.last_verified_at`** (`timestamptz DEFAULT now()`) exists in production; absent from local `supabase/migrations/` (`src/` & `supabase/functions/` have zero references).
2. **`public.exams.last_verified_at`** (`timestamptz DEFAULT now()`) exists in production alongside `20260423173806`'s `last_verified_on` (`src/` & `supabase/functions/` have zero references to `last_verified_at`).
3. **`public.careers.id` type drift:** Local `20260423000002_create_careers_table.sql` defines `id text PRIMARY KEY`, making `20260731000000_create_careers_table.sql` (`CREATE TABLE IF NOT EXISTS ... id uuid`) a no-op on a fresh DB, whereas production has `careers.id : uuid`. No FK in `supabase/migrations/` references `careers(id)` (`user_saved_careers.career_slug` is `text`, `content_reviews.content_id` is an unconstrained `uuid`), so clean installs succeed either way, but TypeScript/admin callers inserting/expecting UUIDs should align `careers.id` intentionally via an owner-approved forward migration if UUID parity is required on staging.

---

## 3. Detailed Review of `20261128*` Migrations (Static Review Only)

### 3.1 `20261128000000_harden_storage_monitoring_rpcs.sql` (`STATICALLY REVIEWED`)
- `DROP FUNCTION IF EXISTS public.clear_educational_data();` cleanly removes the unguarded `TRUNCATE` RPC.
- `public.get_db_size()`: `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, enforces `auth.uid() IS NULL OR NOT (public.is_owner(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role))` (`ERRCODE = '42501'`).
- Privileges: `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ... TO authenticated;`. Confirmed zero code callers invoke `get_db_size()` via `service_role`.

### 3.2 `20261128100000_distributed_rate_limiting.sql` (`STATICALLY REVIEWED`)
- `public.rate_limit_log`: RLS enabled (`ENABLE ROW LEVEL SECURITY`) + `FORCE ROW LEVEL SECURITY` with zero client policies, blocking all `anon`/`authenticated` reads and writes. (Optional non-blocking polish: explicit `REVOKE ALL ON TABLE ... FROM PUBLIC, anon, authenticated;` in a future hardening pass.)
- `public.check_rate_limit(_key, _resource, _max_requests, _window_secs)`: `SECURITY DEFINER`, validates `NULL`/empty/`<= 0` arguments (`ERRCODE = '22023'`), serializes concurrent callers with `pg_advisory_xact_lock(hashtext(_resource || ':' || _key))`, checks count before `INSERT` so denied floods cannot bloat `rate_limit_log`. Executed exclusively by `service_role`. *(Non-blocking note: `SET search_path = pg_catalog, public` would be even stricter than `SET search_path = public`, though `_key`/`_resource` queries use explicit `public.rate_limit_log` and no caller-controlled identifiers.)*
- `public.cleanup_rate_limit_log(_max_age_secs DEFAULT 3600)`: validates `> 0` (`ERRCODE = '22023'`), deletes only rows older than `_max_age_secs`, restricted to `service_role`.
- October coexistence: Does not modify or conflict with `20261026143602_durable_ai_api_rate_limits.sql` (`public.api_request_limits` / `public.consume_ai_quota`).

### 3.3 `20261128200000_fix_fk_cascades_for_account_deletion.sql` (`STATICALLY REVIEWED`)
- Wraps execution in `BEGIN ... COMMIT` using `pg_temp.ensure_auth_users_fk(...)` dropped before `COMMIT`.
- Resolves relation/attribute OIDs strictly via `pg_catalog` (`pg_class`, `pg_namespace`, `pg_attribute`, `pg_constraint`) and inspects every existing FK on each target column without early exit.
- Verifies all 7 relationships accurately:
  1. `public.suspended_users.suspended_by` -> `ON DELETE SET NULL`
  2. `public.site_settings.updated_by` -> `ON DELETE SET NULL`
  3. `public.analysis_configurations.created_by` -> `ON DELETE SET NULL`
  4. `public.analysis_results.user_id` -> `ON DELETE SET NULL`
  5. `public.impersonations.admin_id` -> `DROP NOT NULL` + `ON DELETE SET NULL`
  6. `public.impersonations.target_user_id` -> `DROP NOT NULL` + `ON DELETE SET NULL`
  7. `public.career_history.user_id` -> `ON DELETE CASCADE`
- Preserves already-compliant validated FKs, drops conflicting/unvalidated FKs safely, fails loudly before `ADD CONSTRAINT` if any orphan rows exist (zero automatic data deletion/mutation), and is safe on re-execution.

---

## 4. Disposable Local PostgreSQL 17 Validation Runbook

**Status:** **`NOT TESTED — ENVIRONMENT UNAVAILABLE`** (No Docker daemon or local Postgres 17 binary available in this environment; Jest regex assertions do not substitute for PostgreSQL execution).

Run these exact isolated commands once Docker Desktop (with Supabase CLI local stack `supabase start` or a disposable `postgres:17` + platform stubs) is available, **never** linking production:

```powershell
# Option A (Recommended — provides auth.users, roles, supabase_realtime, and rls_auto_enable() natively):
supabase db reset --local
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -f scripts/validate-migrations.sql
# Verify idempotent re-execution of FK cascade migration:
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql
```

**Expected Validation Outcomes:**
1. All `44` migrations (`20251020091955`..`20261128200000`) apply cleanly from empty DB with zero errors.
2. `scripts/validate-migrations.sql` passes all assertions: `clear_educational_data()` absent, `get_db_size()` `has_function_privilege` false for `anon` and `service_role` and true for `authenticated`, `rate_limit_log` enforces RLS/bounds/advisory-lock/cleanup, and all 7 `auth.users` FKs match expected `confdeltype` (`n`/`c`) and nullability.
3. Re-running `20261128200000` exits `0` with no constraint duplication.
4. Synthetic `auth.admin.deleteUser` smoke test against dummy test records deletes/nullifies linked rows cleanly without FK `23503` errors.
