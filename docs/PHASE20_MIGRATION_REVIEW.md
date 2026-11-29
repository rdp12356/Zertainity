# Zertainity — Phase 20 Migration Review (`20261129000000`)

**Migration File:** [20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql)  
**Size / Hash:** `14,082` bytes | `SHA256: 4292726ABF93E5F926E33B909D0075B406182AA6B49B39B8186BE553B577D316`  
**Total Executable Migrations:** `45` (`20251020091955` through `20261129000000`, verified unique ordering)  
**PostgreSQL Live Execution Status:** **`NOT TESTED — ENVIRONMENT UNAVAILABLE`** (No Docker/Postgres binary on host; verified statically and with offline schema simulator in `careerModelAndSavedCareers.test.ts` — remote execution pending staging/Postgres environment).

---

## 1. Execution & Safety Behavior

1. **Order of Operations (`BEGIN ... COMMIT`):**
   - **Part 1 (`public.user_saved_careers` FIRST):** Queries `pg_catalog.pg_constraint` for any FK on `user_saved_careers` referencing `public.careers`, drops it safely, preserves `user_id -> auth.users(id) ON DELETE CASCADE`, renames `career_id` -> `career_slug` losslessly (or merges cleanly if both columns exist), normalizes lowercase trimmed slugs, fails loudly if NULL/blank/duplicate rows exist, enforces `NOT NULL` and `UNIQUE (user_id, career_slug)`, drops legacy `edit_careers` admin read/delete policies, and restricts `SELECT`/`INSERT`/`DELETE` strictly to `(SELECT auth.uid()) = user_id` (`PUBLIC`/`anon` revoked).
   - **Part 2 (`public.careers` SECOND):** Checks `pg_catalog.pg_constraint` to confirm zero FKs still point to `public.careers`; if `id` is not `uuid`, checks zero NULLs, zero duplicates, and 100% UUID format compliance (**failing loudly on invalid IDs such as `car-*`** rather than rewriting IDs); converts `id` cleanly via `USING btrim(id::text)::uuid` (`SET DEFAULT gen_random_uuid()`); adds `last_verified_at timestamptz DEFAULT now()`; migrates any non-empty legacy `title`/`salary` values into `name`/`salary_entry`; enforces `NOT NULL`, `careers_name_key`, and `careers_demand_check`; creates `idx_careers_category` and `idx_careers_name_trgm`; drops unused legacy `title`, `slug`, `salary` columns.
   - **Part 3 (Inline Validation):** Re-queries `pg_attribute` inside the transaction asserting `careers.id = uuid` and `user_saved_careers.career_slug = text`.

---

## 2. Backward Compatibility & Dual-Target Idempotency
- **Against Clean Install (`44` prior migrations):** Promotes clean-install schema to 100% parity with production UUID `careers` and slug `user_saved_careers`, preserving all `13` seeded UUID records from `20260425161801`.
- **Against Already-Compliant Production (`lsnhzyknfuufscnpixve`):** Guards (`_id_type <> 'uuid'`, `NOT _has_career_id`, `IF NOT EXISTS`) run safely as an idempotent no-op without modifying existing production UUID rows or policies.
- **No Broad Exception Suppression:** Zero `EXCEPTION WHEN others` blocks.

---

## 3. Verification Summary (`src/` & Offline Tests — Actual Observed Outputs)

| Verification Check | Status | Actual Output |
|---|---|---|
| `npx tsc --noEmit` | `VERIFIED PASS` | Exit `0` |
| `npm run lint` | `VERIFIED PASS` | Exit `0` |
| `npm test -- --runInBand` | `VERIFIED PASS` | Exit `0` — `9/9` suites, `69/69` tests (`62.759 s`) |
| `node scripts/adsense-audit.cjs` | `VERIFIED PASS` | Exit `0` — `32` PASS, `0` WARN, `0` FAIL |
| `npm run build` | `VERIFIED PASS` | Exit `0` — 3,068 modules, sitemap (`108` career URLs), `5,778` duplicate checks |
| Node PDF Syntax (`node --check zertainity-pdf-service/index.js`) | `VERIFIED PASS` | Exit `0` |
| Python PDF Syntax (`py_compile backend/main.py`) | `VERIFIED PASS` | Exit `0` |
| Live PostgreSQL Execution of `20261129000000` | **`NOT TESTED`** | Host lacks Docker/Postgres binary; staging not provisioned |
