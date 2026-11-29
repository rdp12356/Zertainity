# Zertainity — Phase 21 Real PostgreSQL Migration Validation Summary

**Final Status:** **`POSTGRESQL ENVIRONMENT UNAVAILABLE — VALIDATION NOT EXECUTED`**  
**PostgreSQL Version Used:** **None available locally** (`docker`, `podman`, `psql`, `pg_ctl`, `initdb`, `postgres` all `NOT_FOUND`; `wsl -l -q` empty; zero `PostgreSQL` / `Docker` directories in `Program Files`).  
**Target Migration Under Review:** [20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql)  
**Updated Size / Hash (Phase 21):** `14,919` bytes | `SHA256: 47285E2451B545486CB615BFF00C43019277B8078091E4403FCCEC492C467754`  
> **Phase 22 Update:** Superseded for Phase 22 legacy `career_id` resolution hardening (`36,672` bytes | `SHA256: 16CF314350C7BA2A21A085431678E3E66C087F72C707440F41226938D1EB49CC`); see `docs/PHASE22_BOOKMARK_DATA_PRESERVATION.md` and `docs/PHASE22_POSTGRESQL_EXECUTION.md`.  
**Remote Mutation Status:** **NONE** — Production `lsnhzyknfuufscnpixve`, staging, Cloudflare, Vercel, and deployments untouched.

---

## 1. Evidence Classification Summary

| Verification Type | Scope | Result | Honest Boundary |
|---|---|---|---|
| **Actual PostgreSQL Execution** | 45-migration clean install, production-shaped fixture, edge-case DML, RLS role/JWT switch, idempotent re-run | **`NOT EXECUTED`** | Host lacks Docker, WSL Linux distros, and local PostgreSQL binaries; remote DBs untouched per safety rules |
| **Static SQL Inspection** | Conflict checks, PL/pgSQL `EXECUTE` safety post-rename, `pg_catalog` introspection, grant least-privilege | **Verified & Hardened in Phase 21** | Static inspection surfaced and fixed 3 edge-case SQL risks prior to execution (Section 2) |
| **Mocked / Simulated Tests** | `useSavedCareers`, `adminCareers`, static catalogue slugs, `20261129000000` TypeScript simulator | **`VERIFIED PASS` (`9/9` suites, `69/69` tests)** | Jest mocks & JS simulators **do not** replace real PostgreSQL execution |

---

## 2. Edge-Case Hardening Applied via Phase 21 Static SQL Inspection

Inspecting the actual SQL of `20261129000000` against Section 6 revealed three edge cases fixed in Phase 21:
1. **Conflicting Dual Columns (`career_id` vs `career_slug`):** Previously, when both `career_id` and `career_slug` existed, blank `career_slug` was backfilled and `career_id` dropped without checking conflicting non-empty values. Added an explicit fail-loud `RAISE EXCEPTION` if `career_id` and `career_slug` hold different non-empty normalized values.
2. **PL/pgSQL Post-Rename Resolution:** Converted post-rename/post-drop `user_saved_careers` validation/normalization queries (`NULL`/blank checks, lowercasing/trimming, duplicate detection) to dynamic `EXECUTE` so Postgres never hits compile-time cached column resolution errors across branch paths.
3. **Least-Privilege `authenticated` Table Grants:** Tightened `REVOKE ALL ON TABLE public.user_saved_careers FROM PUBLIC, anon, authenticated; GRANT SELECT, INSERT, DELETE ON TABLE public.user_saved_careers TO authenticated; GRANT ALL ON TABLE public.user_saved_careers TO service_role;`, explicitly revoking `UPDATE` and `TRUNCATE` from `authenticated`.

---

## 3. Reusable SQL Validation Suite Created

Prepared self-contained, zero-PII SQL scripts under `scripts/pg-validation/` for immediate execution once Docker / Postgres 17 or authorized staging is available:
- [01_clean_install_verify.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/01_clean_install_verify.sql)
- [02_prod_shaped_fixture.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/02_prod_shaped_fixture.sql)
- [03_edge_cases_and_rls.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/03_edge_cases_and_rls.sql)

---

## 4. Phase 21 Local Regression Results (`VERIFIED PASS`)

- `npx tsc --noEmit`: **Exit `0`**
- `npm run lint`: **Exit `0`**
- `npm test -- --runInBand`: **Exit `0`** (`9/9` suites, `69/69` tests, `64.102 s`)
- `node scripts/adsense-audit.cjs`: **Exit `0`** (`PASS: 32 | WARNING: 0 | FAIL: 0`)
- `npm run build`: **Exit `0`** (`3,068` modules built, `public/sitemap.xml` generated)
- `node --check zertainity-pdf-service/index.js`: **Exit `0`**
- `.\backend\.venv\Scripts\python.exe -m py_compile backend/main.py`: **Exit `0`**
