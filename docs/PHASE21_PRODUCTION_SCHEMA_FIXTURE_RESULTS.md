# Zertainity — Phase 21 Production-Shaped Fixture Validation Results

**Actual PostgreSQL Execution Status:** **`NOT EXECUTED — ENVIRONMENT UNAVAILABLE`**  
**Mocked / Simulated Coverage:** **`VERIFIED PASS`** (offline TypeScript simulator inside `careerModelAndSavedCareers.test.ts`, NOT live Postgres)

---

## 1. Reusable Production-Shaped Fixture (`02_prod_shaped_fixture.sql`)

[02_prod_shaped_fixture.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/02_prod_shaped_fixture.sql) constructs a disposable isolated PostgreSQL schema matching Phase 19's read-only production catalog audit (zero prod credentials or data):
1. Creates production-shaped `public.careers` (`id uuid DEFAULT gen_random_uuid()`, `name`, `category`, `demand CHECK`, `education`, `tagline`, `overview`, `salary_*`, `skills`, `entrance_exams`, `last_verified_at`, `official_source_url`, `careers_name_key`).
2. Creates production-shaped `public.user_saved_careers` (`id uuid`, `user_id uuid -> auth.users(id) ON DELETE CASCADE`, `career_slug text NOT NULL`, `UNIQUE (user_id, career_slug)`).
3. Seeds synthetic fixed-UUID career rows and synthetic bookmarks for `student-a@example.test` and `student-b@example.test`.
4. Snapshots pre-migration IDs/names/bookmarks into temp tables, executes [20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql) **twice** (proving idempotency), and asserts via SQL `EXCEPT` queries that **zero** UUIDs, career rows, user ownership, or bookmarks changed or dropped.

## 2. Execution Command (Pending Host Docker / Postgres 17 or Staging)
```powershell
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -f scripts/pg-validation/02_prod_shaped_fixture.sql
```
