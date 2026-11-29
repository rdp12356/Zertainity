# Zertainity — Phase 19 Owner Decisions & Authorization Packet

**Final Phase 19 Status:** **`SCHEMA STRATEGY PROPOSED — OWNER DECISION REQUIRED`**  
**Remote Mutation Status:** Zero commits, zero staging creations, zero remote migrations, zero Edge deployments, and zero secret/Cloudflare changes made. Production (`lsnhzyknfuufscnpixve`) remains untouched and **`NO-GO`**.

---

## Owner Decision 1: Approve Strategy A (Production UUID Schema Canonicalization)
Approve creating **one additive, idempotent forward migration** (`20261129000000_reconcile_careers_and_saved_careers_schema.sql`) and paired frontend fixes so both clean installs and production share the exact same contract:
1. Canonical `public.careers` (`id uuid DEFAULT gen_random_uuid()`, `name NOT NULL UNIQUE`, `demand CHECK`, `education NOT NULL`, `last_verified_at timestamptz`).
2. Canonical `public.user_saved_careers` (`career_slug text NOT NULL`, `UNIQUE (user_id, career_slug)`, no FK to `careers`).
3. Update [Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx) (remove `car-XXXX` client IDs + `title`/`salary`; bind `name`, `category`, `demand`, `education`, `salary_entry`, `official_source_url`) and [useSavedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/hooks/useSavedCareers.ts) (use `career_slug` and remove invalid `careers(slug, ...)` join).

## Owner Decision 2: Remaining Schema Parity Preferences
1. `exams.last_verified_at` & storage bucket `import-files`: Verified unused in code (`0` refs, `0` objects in prod bucket). Confirm leaving omitted from clean installs (or approve optional `exams.last_verified_at` inclusion for 100% column parity).
2. Confirm future production `schema_migrations` alignment (`supabase migration repair --status applied 20261025202700` when eventually promoting post-staging hardening to prod).

## Owner Decision 3: Authorize Staging Provisioning & Database Test Execution
Confirm org `wlcetelcbojoredfdyvy` billing/project slot availability (2 active projects already running account-wide) OR grant Docker Postgres access before authorizing:
- `supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1`
- Execution of [PHASE19_DATABASE_TEST_PLAN.md](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/PHASE19_DATABASE_TEST_PLAN.md) (`supabase db push`, `validate-migrations.sql`, synthetic `careers`/bookmark/deletion cascade verification)
- Separate Edge Function `config.toml` deployment (`verify_jwt = false` for `consume-impersonation` and `explain-analysis`), mandatory LLM provider spend caps, and separate Cloudflare owner remediation checklist ([PHASE18_OWNER_DECISIONS.md](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/PHASE18_OWNER_DECISIONS.md)).
