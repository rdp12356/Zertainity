# Zertainity — Phase 20 Saved-Career Bookmark Repair Report

**Affected Modules:** [src/hooks/useSavedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/hooks/useSavedCareers.ts), [src/lib/savedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/lib/savedCareers.ts), [src/integrations/supabase/types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts)

---

## 1. Root Cause Repaired
Previously, `useSavedCareers.ts` queried `user_saved_careers` using `.from("user_saved_careers" as any)` and `.select("career_id, created_at, careers(slug, name, category)")`, while inserting `{ user_id, career_id: slug }`:
- Against **production** (`user_saved_careers.career_slug`, `careers` has no `slug` column): PostgREST rejected both reads and writes.
- Against **clean install** (`20260731080033` `career_id REFERENCES careers(id)`): saving any catalogue slug (`"software-engineer"`) failed FK constraint `23503`.
- Cross-user `localStorage` bookmarks could leak into a newly signed-in user's state, and RLS/DB failures silently left broken optimistic items on screen.

---

## 2. Implemented Behavior & Safeguards

1. **Canonical `career_slug` Persistence (No `careers.slug` / `career_id` Dependency):**
   - Queries strictly `supabase.from("user_saved_careers").select("id, career_slug, created_at").eq("user_id", uid)`.
   - Inserts `{ user_id, career_slug }` cleanly without `as any` casts.
   - Zero embedded join to `public.careers`.
2. **Session & Cross-User Isolation:**
   - Subscribes to `supabase.auth.getSession()` and `onAuthStateChange`; authenticated sessions fetch exclusively `.eq("user_id", session.user.id)` and store cache under `zertainity_saved_careers:<userId>`.
   - Unauthenticated visitors manage bookmarks locally under `zertainity_saved_careers` without issuing Supabase DB calls.
3. **Optimistic Error Rollback & Idempotency:**
   - RLS `42501` or network failures on `insert`/`delete` revert `savedCareers` state/cache cleanly, set hook `error`, and surface a destructive toast instead of leaving phantom bookmarks.
   - PostgreSQL `23505` duplicate inserts are handled gracefully as idempotent bookmarks (`error === null`).
4. **Catalogue Resolution & Backward Compatibility:**
   - `resolveCareerMetadata()` resolves canonical `title` & `category` from `CAREER_ROLE_DETAILS`, `CAREER_SLUG_BY_LIST_NAME`, and `COMPREHENSIVE_CAREERS`.
   - Unknown or retired slugs (e.g., `"retired-role-2024"`) remain intact (`isKnownSlug: false`) with a humanized display title (`"Retired Role 2024"`). Existing callers (`Careers.tsx`, `CareerRolePage.tsx`, `Results.tsx`, `Dashboard.tsx`) require zero signature changes.
