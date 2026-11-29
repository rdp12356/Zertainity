# Zertainity — Phase 19 Public Careers Schema & History Audit

**Repository:** `C:\Users\Johan Manoj\.gemini\antigravity\scratch\zertainity` (`chore/deps/eslint-10-migration` @ `aaeadf7`)  
**Production Inspected Read-Only:** `lsnhzyknfuufscnpixve` (`Zertainity`, `ap-northeast-1`, Postgres `17.6.1.104`)  
**Remote Mutation Status:** **NONE** — All queries executed read-only against catalog/counts; zero student PII queried.

---

## 1. Exact Column-by-Column Schema Comparison (`public.careers`)

Sources: Read-only `pg_attribute` / `pg_constraint` / `pg_indexes` / `pg_policies` / `pg_depend` on `lsnhzyknfuufscnpixve` vs. local clean-install execution order (`20260423000002` -> `20260425045016` -> `20260425161801` -> `20260731000000`) and [src/integrations/supabase/types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts).

| Column | Production (`lsnhzyknfuufscnpixve`) | Clean Local Install (`44` Migrations) | Codegen (`src/integrations/supabase/types.ts`) | Notes / Drift |
|---|---|---|---|---|
| `id` | `uuid NOT NULL DEFAULT gen_random_uuid()` | `text NOT NULL DEFAULT (gen_random_uuid())::text` | `string` (optional insert) | **Type mismatch (`uuid` vs `text`)**; all `13` prod rows are valid UUIDs |
| `name` | `text NOT NULL` (`UNIQUE` `careers_name_key`, `btree` + `gin_trgm_ops` indexes) | `text NULL` (no `UNIQUE` constraint) | `string` (required insert) | Missing `NOT NULL` & `UNIQUE` locally |
| `title` | **ABSENT** | `text NULL` (created by `20260423000002`) | **ABSENT** | Local-only legacy column used by `Admin.tsx` |
| `slug` | **ABSENT** | `text NULL` (created by `20260423000002`) | **ABSENT** | Local-only legacy column; never populated |
| `category` | `text NOT NULL` (`idx_careers_category`) | `text NOT NULL` | `string` (required) | Matches |
| `salary` | **ABSENT** | `text NULL` (created by `20260423000002`) | **ABSENT** | Local-only legacy column used by `Admin.tsx` |
| `demand` | `text NOT NULL CHECK (demand IN ('Very High','High','Medium','Low'))` | `text NULL` (no `CHECK` constraint) | `string` (required) | Missing `NOT NULL` & `careers_demand_check` locally |
| `education` | `text NOT NULL` | `text NULL` | `string` (required) | Missing `NOT NULL` locally |
| `official_source_url` | `text NULL` | `text NULL` | `string \| null` | Matches |
| `created_at` | `timestamptz NULL DEFAULT now()` | `timestamptz NULL DEFAULT now()` | `string \| null` | Matches |
| `tagline` | `text NULL` (`20260425045016`) | `text NULL` (`20260425045016`) | `string \| null` | Matches |
| `overview` | `text NULL` (`20260425045016`) | `text NULL` (`20260425045016`) | `string \| null` | Matches |
| `salary_entry` | `text NULL` (`20260425045016`) | `text NULL` (`20260425045016`) | `string \| null` | Matches |
| `salary_mid` | `text NULL` (`20260425045016`) | `text NULL` (`20260425045016`) | `string \| null` | Matches |
| `salary_senior` | `text NULL` (`20260425045016`) | `text NULL` (`20260425045016`) | `string \| null` | Matches |
| `skills` | `text[] NULL` (`20260425045016`) | `text[] NULL` (`20260425045016`) | `string[] \| null` | Matches |
| `entrance_exams` | `text[] NULL` (`20260425045016`) | `text[] NULL` (`20260425045016`) | `string[] \| null` | Matches |
| `last_verified_at` | `timestamptz NULL DEFAULT now()` (out-of-band) | **ABSENT** | `string \| null` | Out-of-band in prod; zero runtime code refs |

---

## 2. Production `public.careers` Constraints, Indexes, RLS, Grants & Dependents

- **Row Count & Format (`READ-ONLY`):** `13` rows total (`20260425161801` seeds); `13/13` `id` values match UUID format.
- **Constraints:** `careers_pkey PRIMARY KEY (id)`, `careers_name_key UNIQUE (name)`, `careers_demand_check CHECK (demand = ANY (ARRAY['Very High','High','Medium','Low']))`. Zero incoming or outgoing foreign keys.
- **Indexes:** `careers_pkey`, `careers_name_key`, `careers_name_trgm_idx` (`gin (name gin_trgm_ops)`), `idx_careers_name_trgm` (`gin (name gin_trgm_ops)`), `idx_careers_category`.
- **RLS & Policies (`relrowsecurity = true`, `relforcerowsecurity = false`):**
  - `Anyone can view careers` (`SELECT`, `roles: public`, `true` — note `20261027051607` dropped duplicate `"Careers are viewable by everyone"`).
  - `Admins can manage careers` (`ALL`, `authenticated`, `has_role(auth.uid(), 'admin'::app_role)`).
  - `Users with edit_careers permission can insert/update/delete careers` (`INSERT`/`UPDATE`/`DELETE`, `public`, `has_permission(auth.uid(), 'edit_careers'::app_permission)`).
- **Grants (`relacl`):** `{postgres=arwdDxtm/postgres,anon=arwdm/postgres,authenticated=arwdm/postgres,service_role=arwdDxtm/postgres}` (`20261027051607` revoked `TRUNCATE`/`REFERENCES`/`TRIGGER` from `anon`/`authenticated`).
- **Triggers / Publications / RPC Refs:** `0` triggers; active in `PUBLICATION supabase_realtime`; `rpc_body_refs` only historical `clear_educational_data` (scheduled to drop in `20261128000000`).
- **Cross-Table References:** `0` rows in `public.content_reviews` where `content_kind ILIKE '%career%'`; `0` rows in `public.user_saved_careers`. **Critical paired mismatch:** Production `user_saved_careers` has `career_slug text NOT NULL` (`UNIQUE (user_id, career_slug)` with NO FK to `public.careers`), whereas local [20260731080033_create_user_saved_careers_table.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20260731080033_create_user_saved_careers_table.sql) defines `career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE`!

---

## 3. Conflicting Migration History Reconstruction (Section 5)

| Migration | Behavior on Clean Install | Behavior Against Production |
|---|---|---|
| `20260423000002_create_careers_table.sql` | Creates `public.careers` (`id text DEFAULT gen_random_uuid()::text`, `title`, `slug`, `salary`, `name`, `category`, `demand`, `education`, `official_source_url`), RLS, `supabase_realtime` | **No-op on table creation (`IF NOT EXISTS`)** because prod `careers` (`id uuid`) was created before/outside this file; policies/realtime idempotent (`DROP IF EXISTS` / `DO`) |
| `20260425045016_enhance_data_schema_v2.sql` | Adds `tagline`, `overview`, `salary_entry`, `salary_mid`, `salary_senior`, `skills`, `entrance_exams` | Identical columns added idempotently (`IF NOT EXISTS`) |
| `20260425161801_clean_and_seed_verified_data.sql` | `TRUNCATE ... CASCADE`; inserts 13 careers using `(name, category, demand, education, official_source_url)` | Matches production's 13 seeded UUID rows |
| `20260731000000_create_careers_table.sql` | **No-op on table creation (`IF NOT EXISTS`)**: skips `(id text PRIMARY KEY, title NOT NULL, ...)` because `20260423000002` already created `careers`. Drops/recreates policies (`DROP POLICY IF EXISTS`) and ensures `supabase_realtime`. Notice that **by itself**, `20260731000000` omits `name`, `slug`, `education`, `official_source_url`, `tagline`..`entrance_exams`, and `DEFAULT` on `id`. | **No-op on table creation**; policies/realtime applied |
| `20260731080033_create_user_saved_careers_table.sql` | Creates `user_saved_careers` with `career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE` — **blocks converting `careers.id` to `uuid` unless reconciled first!** | **No-op on table creation (`IF NOT EXISTS`)** because prod already had `user_saved_careers` with `career_slug text NOT NULL` and zero FK to `careers` |
| `20261025202854` & `20261027051607` | Drops legacy `"Enable all for authenticated users"` and duplicate `"Careers are viewable by everyone"`, revokes `TRUNCATE`/`REFERENCES`/`TRIGGER` | Already applied in prod |

---

## 4. Classification of Remaining Schema Differences (Section 6)

Verified across `src/`, `supabase/functions/`, `scripts/`, and `.github/` (`Select-String` found zero dynamic bucket names, upload/download helpers, `.storage` calls, or Edge/cron references):

| Difference | Clean Install | Production | Runtime App / Backend Usage | Classification |
|---|---|---|---|---|
| `careers.last_verified_at` | Absent | `timestamptz DEFAULT now()` | Referenced only in generated `types.ts`; zero runtime queries, triggers, or scripts read/write it | **`Required only for production parity`** (include cleanly in proposed forward reconciliation migration) |
| `exams.last_verified_at` | Absent (`last_verified_on` exists via `20260423173806`) | Both `last_verified_on` & `last_verified_at` exist | Zero runtime queries, triggers, or scripts reference `exams.last_verified_at` | **`Unused and safe to omit`** (or optional 1-line `ADD COLUMN IF NOT EXISTS` for 100% parity) |
| Storage bucket `import-files` | Absent | Exists (`public: true`, no size limit, **0 objects**, **0 `storage` policies**) | Zero `.storage` / `import-files` references across `src/`, `supabase/functions/`, `scripts/`, or SQL | **`Unused and safe to omit`** (provision private with size limit on staging only if CSV import UI is ever added) |
