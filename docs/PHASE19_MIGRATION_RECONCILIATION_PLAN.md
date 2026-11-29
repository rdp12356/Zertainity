# Zertainity — Phase 19 Strategy Evaluation & Migration Reconciliation Plan

**Status:** **`SCHEMA STRATEGY PROPOSED — OWNER DECISION REQUIRED`**  
**Scope:** Reconciling local clean-install (`careers.id text` + `title`/`salary`, `user_saved_careers.career_id`) with live production (`lsnhzyknfuufscnpixve`: `careers.id uuid` + `name`/`education`/`salary_*`, `user_saved_careers.career_slug`). Zero SQL or code modified yet pending owner strategy approval.

---

## 1. Strategy Evaluation Matrix

### Strategy A — Preserve Production UUID Schema + Forward Reconciliation (**RECOMMENDED**)
Adopt live production (`lsnhzyknfuufscnpixve`) and generated [types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts) as canonical (`public.careers.id uuid` + `name`/`demand`/`education`/`salary_*`/`last_verified_at`, and `public.user_saved_careers.career_slug text` without FK to `careers`), bridged cleanly by one idempotent forward SQL migration plus targeted updates to `Admin.tsx` and `useSavedCareers.ts`.

- **Advantages:** Zero changes or risk to production's live schema or 13 seeded career rows; matches [types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts); aligns `user_saved_careers.career_slug` with every static catalog/detail/quiz route (`"software-engineer"`, etc.); preserves all 44 existing migrations untouched.
- **Risks:** Historical `car-XXXX` mock IDs & `title`/`salary` inputs in [Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx) must be updated alongside deploying the reconciliation (`Admin.tsx` already fails against prod today).
- **Required Migrations:** `1` new additive/idempotent forward migration (proposed timestamp `20261129000000_reconcile_careers_and_saved_careers_schema.sql`).
- **Data-Loss Risks:** Zero on production (13/13 existing rows are already valid UUIDs and idempotent guards leave prod untouched; `0` rows in `user_saved_careers`). On clean installs, pre-existing 13 seeded rows from `20260425161801` already use `gen_random_uuid()::text` -> lossless `::uuid` cast!
- **FK Impact:** Removes the mismatched `user_saved_careers_career_id_fkey` (`career_id text REFERENCES careers(id)`) that crashes clean-install bookmarking and blocks `careers.id` `uuid` alignment; restores `UNIQUE (user_id, career_slug)`.
- **Frontend / Backend Impact:** Requires updating `Admin.tsx` (UUID auto-generation / omit manual `car-` ID, bind `name`, `category`, `demand` enum `Very High`/`High`/`Medium`/`Low`, `education`, `salary_entry`, `official_source_url`) and `useSavedCareers.ts` (use `career_slug` instead of `career_id` + drop invalid `careers(slug, ...)` join). Zero Edge Function changes.
- **Rollback Feasibility:** High — forward SQL runs on empty staging/local first and is an idempotent no-op on prod; frontend diff cleanly revertible.
- **Expected Production Downtime:** `0 ms` (guards skip already-compliant prod tables without table rewrite).

---

### Strategy B — Preserve Local `text`-ID (`car-` + `title`/`salary`) Schema (**REJECTED**)
- **Summary:** Rewrite production `public.careers.id` (`uuid` -> `text`), drop or relax prod `NOT NULL`/`CHECK` constraints, add `title`/`salary`, and keep `user_saved_careers.career_id REFERENCES careers(id)`.
- **Why Rejected:** (1) Unnecessarily alters working production tables and contradicts auto-generated [types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts); (2) **Still leaves `user_saved_careers` broken**, because student bookmark actions save static catalog slugs (`"software-engineer"`) that do not exist in the 13-row DB `careers` table (`23503` FK violation); (3) Encourages non-standard `car-` random 4-digit timestamp strings (`Date.now().slice(-4)` collides frequently) and legacy UI columns; (4) Requires schema-altering lock/rewrite on prod with complex down-migration.

---

### Strategy C — Database Compatibility Layer (`VIEW` + `INSTEAD OF` Triggers / RPC Adapter) (**NOT RECOMMENDED**)
- **Summary:** Add a view/RPC mapping `name <-> title` and `salary_entry <-> salary` on top of production UUID `careers` so stale `Admin.tsx` works unchanged.
- **Why Not Recommended:** (1) Still fails when `Admin.tsx` passes `id = 'car-XXXX'` into a `uuid` primary key unless intercepted with `INSTEAD OF` triggers synthesizing UUIDs and discarding the client ID; (2) Leaves `user_saved_careers` (`career_id` vs `career_slug`) completely broken on clean installs and prod; (3) Adds fragile hidden DB trigger indirection just to avoid a ~20-line React cleanup in `Admin.tsx`.

---

## 2. Proposed Idempotent Forward Migration (`Strategy A`)

**Candidate Filename (NOT created yet — awaiting owner decision):**  
`supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql`

- **Pre-checks (`BEGIN ... COMMIT`):**
  1. **Reconcile `public.user_saved_careers` BEFORE `public.careers.id` conversion:**
     - If column `career_id` exists and `career_slug` does not: drop `user_saved_careers_career_id_fkey` (`contype = 'f'` referencing `careers`), rename `career_id` -> `career_slug`, ensure `UNIQUE (user_id, career_slug)` (`user_saved_careers_user_id_career_slug_key`). (Complete **no-op** on production, which already has `career_slug`!)
  2. **Reconcile `public.careers` cleanly & idempotently:**
     - If `careers.id` is `text`: verify 100% of existing rows match UUID regex (fails loudly rather than rewriting invalid data if any legacy `car-` rows existed cleanly); drop default -> `ALTER COLUMN id TYPE uuid USING id::uuid` -> `SET DEFAULT gen_random_uuid()`.
     - Normalize columns to match production: `ADD COLUMN IF NOT EXISTS last_verified_at timestamptz DEFAULT now()`; backfill `name = COALESCE(NULLIF(btrim(name), ''), title)` if `title` exists cleanly before `SET NOT NULL`; backfill `demand` / `education` defaults cleanly only if null, enforce `careers_demand_check` (`'Very High'`, `'High'`, `'Medium'`, `'Low'`) and `careers_name_key` (`UNIQUE (name)`). Drop unused legacy local columns `title`, `slug`, `salary` only once `Admin.tsx` update is paired cleanly (or deprecate/drop `DROP COLUMN IF EXISTS title, slug, salary`).
     - Ensure `exams.last_verified_at timestamptz DEFAULT now()` if full parity with prod is approved.
- **Explicit Rollback / Recovery Plan:**
  - Validate first on empty PostgreSQL 17 / `zertainity-staging` (zero production data at risk; staging can be wiped/recreated anytime).
  - If ever run against a non-empty database with legacy `car-` rows, the pre-conversion UUID regex check aborts the transaction cleanly (`ROLLBACK`) with zero data loss or partial changes.
- **Post-Migration Validation Queries:** Verify `pg_attribute` column names/types/defaults match production `lsnhzyknfuufscnpixve` 100%, confirm `careers_pkey` / `careers_name_key` / `careers_demand_check` / `user_saved_careers_user_id_career_slug_key`, confirm RLS enabled & policies preserved, and run synthetic insert/update/delete + bookmark save/unsave checks.
