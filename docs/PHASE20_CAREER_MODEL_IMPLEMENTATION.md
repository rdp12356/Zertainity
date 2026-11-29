# Zertainity — Phase 20 Canonical Career Data Model Implementation

**Repository:** `C:\Users\Johan Manoj\.gemini\antigravity\scratch\zertainity` (`chore/deps/eslint-10-migration` @ `aaeadf7`)  
**Scope:** Local implementation aligning `public.careers`, `public.user_saved_careers`, TypeScript domain/Supabase types, `useSavedCareers`, and `Admin.tsx` with the verified production UUID + slug contract. Zero remote mutations performed.

---

## 1. Canonical Architecture Implemented

1. **Database Directory Catalog (`public.careers`):**
   - Primary key: `id uuid NOT NULL DEFAULT gen_random_uuid()` (server-generated PostgreSQL UUIDs; client-generated `'car-' + ...` IDs eliminated).
   - Required columns: `name text NOT NULL` (`UNIQUE` `careers_name_key`), `category text NOT NULL`, `demand text NOT NULL CHECK (demand IN ('Very High','High','Medium','Low'))`, `education text NOT NULL`.
   - Optional enriched columns: `tagline`, `overview`, `salary_entry`, `salary_mid`, `salary_senior`, `skills text[]`, `entrance_exams text[]`, `official_source_url text`, `last_verified_at timestamptz DEFAULT now()`, `created_at timestamptz DEFAULT now()`.
2. **Student Bookmarks (`public.user_saved_careers`):**
   - Columns: `id uuid DEFAULT gen_random_uuid() PRIMARY KEY`, `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, `career_slug text NOT NULL`, `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`, `UNIQUE (user_id, career_slug)`.
   - Zero FK to `public.careers` — bookmark identity uses canonical static catalogue slugs (`"software-engineer"`, `"doctor-mbbs"`, etc.), decoupled cleanly from admin DB `careers` UUIDs and preserving user privacy via own-user RLS (`(SELECT auth.uid()) = user_id`).
3. **Static Career Catalogue Integrity Verified:**
   - Checked `CAREER_ROLE_DETAILS` (all keys unique, non-empty, lowercase `[a-z0-9-]+`), `CAREER_SLUG_BY_LIST_NAME` (zero dangling targets), and `COMPREHENSIVE_CAREERS` (unique case-insensitive names) in Jest ([careerModelAndSavedCareers.test.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/security/careerModelAndSavedCareers.test.ts)). Existing public URLs `/careers/:slug` are untouched.

---

## 2. Modified & Created Source Files

- [src/integrations/supabase/types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts) — Added strictly typed `user_saved_careers` table definition matching live production (`career_slug`, `created_at`, `id`, `user_id`).
- [src/lib/savedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/lib/savedCareers.ts) — Typed slug normalization, static catalogue metadata resolver (with graceful fallback for unknown/retired slugs), user-scoped cache key helper, and deduplication.
- [src/hooks/useSavedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/hooks/useSavedCareers.ts) — Removed `"user_saved_careers" as any`, removed `career_id` & broken `careers(...)` embedded join, bound reads/writes strictly to `career_slug` and `session.user.id`, added auth-state listener, rollback on DB/RLS failure, and idempotent `23505` duplicate handling.
- [src/lib/adminCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/lib/adminCareers.ts) — Extracted strongly typed CRUD & validation module for `public.careers` (`ALLOWED_CAREER_DEMANDS`, UUID validation, zero `'car-'` IDs, URL scheme check, no false success toasts on RLS/0-row errors).
- [src/pages/Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx) — Updated `CareerItem`, form state, table columns, save/delete handlers, and UI controls to canonical production fields.
- [supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql) — Forward idempotent schema reconciliation migration.
- [src/security/careerModelAndSavedCareers.test.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/security/careerModelAndSavedCareers.test.ts) — Unit, React 19 hook, catalogue slug integrity, and offline migration simulation tests.
