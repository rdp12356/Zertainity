# Zertainity — Phase 18 Clean-Install Database Validation & Drift Report

**Target Staging Environment:** `zertainity-staging` (not yet created; `BLOCKED BY OWNER AUTHORIZATION`)  
**Linked Reference Checked Read-Only:** `lsnhzyknfuufscnpixve` (`Zertainity`, `ap-northeast-1`)  
**Live PostgreSQL Execution Status:** **`NOT TESTED`** (`docker`, `psql`, `pg_ctl`, `initdb`, `postgres` unavailable locally; staging creation not authorized yet)  
**Remote Mutation Status:** **NONE** — Zero SQL writes or `supabase db push` executed remotely.

---

## 1. Independent Audit of Phase 17 Prerequisite & 10th October Migration

### 1.1 [20261025202700_create_grouped_education_views.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261025202700_create_grouped_education_views.sql) (`STATICALLY REVIEWED`)
- **Bytes / Hash:** `3,248` bytes | `SHA256: DE3AF4C041E805C642EBFFF00AEB2E6C04C75A4393A8ED89A3E402A5713057CB`
- **Backing Columns:** `ALTER TABLE IF EXISTS public.colleges ADD COLUMN IF NOT EXISTS last_verified_at timestamp with time zone DEFAULT now();` and identical statement on `public.schools` — matches read-only production `pg_attribute` (`timestamp with time zone`, nullable, `DEFAULT now()`), safe and idempotent.
- **View Parity:** Recreates `public.grouped_colleges` and `public.grouped_schools` verbatim from production `pg_get_viewdef` using explicit schema-qualified `public.colleges` and `public.schools`. Preserves every column name, order, and type (`id` `(min(id::text))::uuid`, `branch_count` `count(*)`, etc.).
- **Security & Access:** Sets `WITH (security_invoker = true)`, compatible with `"Anyone can view colleges/schools"` (`FOR SELECT USING (true)`) and admin/owner-only mutations. Explicitly executes `REVOKE ALL ... FROM PUBLIC; GRANT SELECT ... TO anon, authenticated, service_role;` so no unintended write privileges are added. Exposes only public institutional directory fields (zero PII). Does not overwrite unrelated objects and clearly documents that it has NOT been applied to production.

### 1.2 [20261025202854_lock_down_public_education_data_and_destructive_rpc.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261025202854_lock_down_public_education_data_and_destructive_rpc.sql) (`STATICALLY REVIEWED`)
- **Bytes / Hash:** `1,059` bytes | `SHA256: 2FC9C0E074912B0B4079CCF671A834AEACAE61AC3869DF85EDC78849994A94F8` (byte-identical to `docs/recovered-migrations-202610/`).
- Immediately follows `20261025202700`; `ALTER VIEW public.grouped_colleges SET (security_invoker = true)` and `grouped_schools` resolve cleanly without missing-relation failures (`clear_educational_data()` grant adjusted temporarily here is later dropped cleanly by `20261128000000`).

---

## 2. Verification of Remaining Out-of-Band Schema Drift (Codebase + Prod Audit)

| Drift Item | Production State (`lsnhzyknfuufscnpixve`) | Clean Install State (`44` migrations) | App / Backend Code References (`Select-String`) | Staging Action Required | Blocking Status |
|---|---|---|---|---|---|
| `public.careers.last_verified_at` | Exists (`timestamptz NULL DEFAULT now()`) | Absent | `0` refs in `src/`, `supabase/functions/`, `supabase/migrations/` | Optional forward migration if full parity desired | **Non-blocking** on staging clean install |
| `public.exams.last_verified_at` | Exists (`timestamptz NULL DEFAULT now()`) alongside `last_verified_on` | Has `last_verified_on` (`20260423173806`); `last_verified_at` absent | `0` refs in `src/`, `supabase/functions/`, `supabase/migrations/` | Optional forward migration if full parity desired | **Non-blocking** on staging clean install |
| `public.careers.id` & column shape | `id uuid` (`name`, `category`, `demand`, `education`, `tagline`..`official_source_url`; **no** `title`, **no** `salary`) | `20260423000002` creates `id text`, `title`, `name`, `slug`, `salary`, `demand`, `education`, `official_source_url` (`20260731000000` is a `IF NOT EXISTS` no-op; **no FK** references `careers(id)`) | `Admin.tsx:465-468` inserts `id: 'car-' + ...`, `title`, `category`, `salary`, `demand` — **matches clean-install schema, NOT prod `uuid` schema**! `20260425161801` seeds `name, category, demand, education, official_source_url` (compatible with clean install). | Owner decision needed before reconciling prod vs clean-install `careers` contract (`Admin.tsx` career save fails against prod's `uuid`/`NOT NULL` columns today, succeeds against clean-install `20260423000002`!) | **Clean install runs without SQL failure**; functional drift requires owner alignment |
| Storage bucket `import-files` | Exists (`public: true`, no size limit) | Absent (not in SQL migrations) | `0` refs in `src/` (`.storage.` / `import-files`), `supabase/functions/`, or SQL | Skip or create manually (private + size limit) on staging | **Non-blocking** |

---

## 3. Full 44-Migration Chain Static Validation (`STATICALLY REVIEWED`)

Executed PowerShell static audit across `supabase/migrations/*.sql`:
- **Chronology & Uniqueness:** `Total=44`, `UniqueVersions=44`, `DuplicateTimestamps=0`.
- **SECURITY DEFINER & `search_path` Audit:** Only historical `20260425130314` (`get_db_size`, `clear_educational_data`) omitted `SET search_path`; both were later hardened in `20261026130151` and then replaced/dropped by `20261128000000`. All active `SECURITY DEFINER` RPCs set explicit `SET search_path = ''`, `SET search_path = public, pg_catalog`, `SET search_path = pg_catalog, public`, or `SET search_path = public`.
- **Safeguarded Destructive Statements:** Only `20260425161801_clean_and_seed_verified_data.sql` calls `TRUNCATE ... CASCADE` (historical clean seed script prior to live data; **never** re-executed on existing production DB), and `20261128000000` safely `DROP FUNCTION IF EXISTS public.clear_educational_data()`. Zero `DROP TABLE` or unguarded `DELETE` statements.
- **November `20261128*` Summary:**
  - `20261128000000`: `clear_educational_data()` dropped; `get_db_size()` restricted to `authenticated` admin/owner (`PUBLIC`, `anon`, `service_role` revoked).
  - `20261128100000`: `rate_limit_log` (`ENABLE` + `FORCE ROW LEVEL SECURITY`, zero client policies), `check_rate_limit()` (`pg_advisory_xact_lock`, pre-insert count check, input validation `22023`, `service_role` only), `cleanup_rate_limit_log()` (`service_role` only); preserves October's `api_request_limits` / `consume_ai_quota()`.
  - `20261128200000`: `BEGIN...COMMIT`, `pg_catalog`-based inspection of all 7 `auth.users` FKs, preserves compliant constraints, checks orphans explicitly before `ADD CONSTRAINT` without deleting user rows, cleans up `pg_temp` helper, idempotent on re-run.

---

## 4. PostgreSQL Execution Plan (Pending Staging Authorization / Docker)

**Current Execution Result:** **`NOT TESTED`** (`docker`, `psql`, `pg_ctl`, `initdb`, `postgres` absent on host; no remote staging DB exists yet).

Once `zertainity-staging` is authorized and created (verify empty DB & `<STAGING_REF> != lsnhzyknfuufscnpixve`):
1. `supabase link --project-ref <STAGING_REF>`
2. `supabase db push --include-all` (capture complete output; abort on first error; no migration repair)
3. Execute [scripts/validate-migrations.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/validate-migrations.sql) via `psql -v ON_ERROR_STOP=1`
4. Re-execute `supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql` to prove idempotency
5. Verify all `get_db_size()` role outcomes (`anon`, `service_role`, unauthenticated `authenticated`, student, admin, owner), `clear_educational_data()` absence, `rate_limit_log` isolation, and all 7 synthetic user-deletion FK cascades.
