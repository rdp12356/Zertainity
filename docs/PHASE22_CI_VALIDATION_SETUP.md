# Zertainity — Phase 22 CI PostgreSQL Validation Setup

**Workflow File:** [.github/workflows/pg-migration-validation.yml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/.github/workflows/pg-migration-validation.yml)  
**Pinned Supabase CLI Version:** `2.110.0` (`supabase/setup-cli@v1`)  
**Remote Execution Status:** **NOT PUSHED / NOT TRIGGERED** (local-only creation; awaits explicit owner authorization).

---

## 1. Local-Only Security & Cost Controls in CI Workflow

1. **Zero remote Supabase access:** Workflow checks `test -z "${SUPABASE_ACCESS_TOKEN:-}"`, uses no `secrets.*`, runs no `supabase link`, `--linked`, or `db push`, and provisions zero cloud resources.
2. **Ephemeral runner database:** Starts local Supabase Docker Postgres via `supabase start -x studio,inbucket,imgproxy,edge-runtime,logflare,vector,supavisor` on `127.0.0.1:54322`, logs `SELECT version();`, and tears down cleanly via `supabase stop --no-backup || true`.
3. **Triggers:** Runs only on `pull_request` / `push` to `["main", "ui-revamp", "chore/deps/eslint-10-migration"]` when migration or validation paths change, plus manual `workflow_dispatch`.

---

## 2. Isolated PostgreSQL Validation Scripts Executed by Workflow

| Step | Script / Command | Target Database | Purpose |
|---|---|---|---|
| Clean install reset | `supabase db reset --local` | `postgres` (clean) | Applies all `45` local migrations from scratch |
| Security / cascade verification | [scripts/validate-migrations.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/validate-migrations.sql) | `postgres` | Verifies `20261128*` RPC search paths, rate limiting, and `auth.users` deletion cascades |
| Clean-install contract proof | [01_clean_install_verify.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/01_clean_install_verify.sql) | `postgres` (rolled-back tx) | Confirms `careers.id uuid`, removed `title`/`slug`/`salary`/`career_id`, `UNIQUE(user_id, career_slug)`, RLS & grants |
| Production-shaped fixture | [02_prod_shaped_fixture.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/02_prod_shaped_fixture.sql) | `phase22_prod_fixture` (isolated DB) | Creates isolated DB, seeds UUID careers & bookmarks, runs `20261129000000` twice, verifies byte-for-byte preservation |
| Edge-case & RLS suite | [03_edge_cases_and_rls.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/scripts/pg-validation/03_edge_cases_and_rls.sql) | `phase22_edge_cases` (isolated DB) | Runs Cases 1–8 (`career_id` UUID conversion, `car-*` failure, orphan UUID failure, conflict failure, collision failure, duplicate UUID failure) + real `SET LOCAL ROLE` RLS isolation |
