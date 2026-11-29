# Zertainity — Phase 20 Admin Career CRUD Repair Report

**Affected Modules:** [src/lib/adminCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/lib/adminCareers.ts), [src/pages/Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx)

---

## 1. Legacy Defects Eliminated
- Removed client-side mock ID synthesis (`const id = 'car-' + Date.now().toString().slice(-4)`).
- Removed stale column mappings (`title`, `salary`, and invalid `"Moderate"` demand option that violated Postgres CHECK constraint `careers_demand_check`).
- Removed unverified `.update()` / `.delete()` calls that could display success toasts on 0-row RLS denials.

---

## 2. Canonical CRUD & Security Controls

1. **Strict Canonical Production Contract:**
   - `CanonicalCareer` maps 1:1 to `Database["public"]["Tables"]["careers"]["Row"]`.
   - Required fields: `name` (`<= 200`), `category` (`<= 120`), `education` (`<= 300`), and `demand` strictly validated against `["Very High", "High", "Medium", "Low"]`.
   - Optional supported fields: `salary_entry`, `salary_mid`, `salary_senior`, `tagline`, `overview`, `skills`, `entrance_exams`, `official_source_url` (validated for `https://` or `http://`), and server timestamp `last_verified_at`.
   - Never sets `id` on insert (`PostgreSQL gen_random_uuid()` creates UUIDs) and never passes `role` or ownership fields.
2. **UUID Verification & Error Handling:**
   - Update and delete reject any non-UUID `id` locally (`UUID_PATTERN` check) and check `.select().maybeSingle()` results so `23505` duplicate names, `42501` RLS denials, or missing records always trigger an error toast and preserve modal/form state rather than showing false success.
   - `handleDeleteCareer` prompts via `window.confirm` before deleting and cleans `careers` state only after confirmed DB deletion.
3. **Preserved Admin Authorization:** Existing `Admin.tsx` `user_roles` authentication checks and Supabase `Admins can manage careers` / `edit_careers` RLS policies remain unchanged.
