# Zertainity — Phase 19 Reproducible PostgreSQL 17 Test Plan

**PostgreSQL Execution Status Today:** **`NOT EXECUTED — ENVIRONMENT UNAVAILABLE`**  
**Host Tooling Check:** `docker`, `psql`, `pg_ctl`, `initdb`, `postgres` all `NOT_FOUND`. Existing GitHub Actions CI ([ci.yml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/.github/workflows/ci.yml)) runs only Node/Vitest-free Jest (`npm test`) and `npm run build` with no PostgreSQL service container yet.  
**Constraint:** No host software installed; zero remote DB tests run against production or staging yet.

---

## 1. Environment Options Evaluated

1. **Local Supabase Stack (`supabase start` / `supabase db reset --local`):** Requires Docker Desktop. Provides managed PostgreSQL 17 plus native `auth.users`, `anon`/`authenticated`/`service_role`, `supabase_realtime`, and `public.rls_auto_enable()`. *(Not currently available on this host.)*
2. **GitHub Actions CI PostgreSQL 17 / `supabase/setup-cli` Job:** Can execute full clean-install validation automatically on PRs using `supabase/setup-cli` + `supabase start` in `ubuntu-latest` (`docker` pre-installed). *(Not configured in `ci.yml` today — strong recommendation.)*
3. **Authorized Isolated Staging (`zertainity-staging`):** Clean Supabase-managed Postgres 17 instance in `ap-south-1`, gated on owner authorization.

---

## 2. Reproducible 9-Step Clean-Install Validation Sequence

Run strictly against an **empty local Postgres 17 / Supabase CLI instance** OR **authorized `zertainity-staging`** (never `lsnhzyknfuufscnpixve`):

1. **Initialize empty database:** `supabase db reset --local` (or `supabase db push --project-ref <STAGING_REF>` on blank staging).
2. **Apply all migrations in order:** Verify all `44` baseline migrations (plus approved `20261129000000_reconcile_careers_and_saved_careers_schema.sql`) execute with exit `0` and zero migration repairs.
3. **Verify expected tables & views (`pg_class`):** Confirm all `21` `public` tables (`admin_email_entitlements`..`user_saved_careers`, `rate_limit_log`) + `public.grouped_colleges` and `public.grouped_schools` (`security_invoker=true`).
4. **Verify RLS & grants:** Confirm `relrowsecurity = true` on all public tables, `FORCE RLS` on `impersonations`, `content_reviews`, `rate_limit_log`, zero `TRUNCATE`/`REFERENCES`/`TRIGGER` privileges for `anon`/`authenticated`, and `clear_educational_data()` absent.
5. **Verify reconciled `careers` & `user_saved_careers` schemas (`pg_attribute` + `pg_constraint`):**
   - `public.careers.id` is `uuid NOT NULL DEFAULT gen_random_uuid()`, `name NOT NULL UNIQUE`, `demand CHECK (...)`, `education NOT NULL`, `last_verified_at timestamptz`.
   - `public.user_saved_careers.career_slug` is `text NOT NULL` with `UNIQUE (user_id, career_slug)` and NO foreign key to `careers(id)`.
6. **Verify idempotent re-execution:** Run `psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql` (and `20261129000000`) a second time cleanly (`0` errors, unchanged constraints).
7. **Run verification script:** Execute `psql -v ON_ERROR_STOP=1 -f scripts/validate-migrations.sql` and confirm zero assertion exceptions.
8. **Run synthetic `careers` CRUD test (rollback-wrapped SQL or API test):** Insert synthetic career without client ID (server generates `uuid`), update `salary_entry`, read filtered list, delete row; confirm invalid `demand` fails CHECK `23514`.
9. **Run synthetic `user_saved_careers` & account-deletion cascade test:** Insert synthetic `auth.users` row, save `"software-engineer"` bookmark into `user_saved_careers`, invoke `auth.admin.deleteUser()`, verify cascade deletion removes `user_saved_careers`, `user_profiles`, `user_roles`, `career_history`, while `SET NULL` constraints preserve `audit_log` / `impersonations` / `analysis_results` cleanly without FK `23503` errors.
