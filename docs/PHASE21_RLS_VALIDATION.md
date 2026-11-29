# Zertainity — Phase 21 PostgreSQL RLS Behavior Validation Report

**Actual PostgreSQL Execution Status:** **`NOT EXECUTED — ENVIRONMENT UNAVAILABLE`**  
**Static SQL Inspection:** Confirmed `ALTER TABLE public.user_saved_careers ENABLE ROW LEVEL SECURITY`, legacy `edit_careers` admin read/delete policies dropped, strict `(SELECT auth.uid()) = user_id` policies for `SELECT`/`INSERT`/`DELETE` (`TO authenticated`), `REVOKE ALL FROM PUBLIC, anon, authenticated`, and `GRANT SELECT, INSERT, DELETE TO authenticated`.  
**Mocked Hook Tests:** Verified client `.eq("user_id", uid)` scoping and RLS `42501` error rollback in `careerModelAndSavedCareers.test.ts`.

---

## 1. Real PostgreSQL RLS Isolation Script (`03_edge_cases_and_rls.sql`)

Once connected to a disposable PostgreSQL 17 instance initialized by [01_clean_install_verify.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/01_clean_install_verify.sql) or [02_prod_shaped_fixture.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/02_prod_shaped_fixture.sql), [03_edge_cases_and_rls.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/03_edge_cases_and_rls.sql) tests inside a rolled-back transaction:
1. **`SET LOCAL ROLE anon`:** Confirms `SELECT` on `public.user_saved_careers` raises `insufficient_privilege`.
2. **`SET LOCAL ROLE authenticated` + `request.jwt.claims` (`sub = User A`):**
   - `SELECT COUNT(*)` returns strictly `1` (User A's own row; User B hidden).
   - `INSERT` targeting `user_id = User B` fails with RLS violation (`insufficient_privilege`).
   - `UPDATE` fails with `insufficient_privilege` (revoked table grant).
   - `DELETE` targeting `user_id = User B` affects `0` rows (`ROW_COUNT = 0`).
   - Self `INSERT` and self `DELETE` for User A succeed cleanly.
