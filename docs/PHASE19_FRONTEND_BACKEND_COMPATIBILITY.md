# Zertainity — Phase 19 Frontend & Backend Compatibility Report

**Confidence Level:** **High** (verified directly via full codebase `Select-String`, `read_file` inspection of all career/Edge files, and read-only production `pg_attribute` / `pg_policies` / `supabase functions list`).

---

## 1. End-to-End Career ID & Slug Trace

| Feature Area | Identifier Format Used | Data Source | Actual Code Path | Compatibility Status |
|---|---|---|---|---|
| Career Listing (`/careers`) | Human kebab-case **slug** (`"software-engineer"`) | Static TS (`COMPREHENSIVE_CAREERS`, `CAREER_SLUG_BY_LIST_NAME`) | [Careers.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Careers.tsx#L19-L44) | Safe — zero DB `careers` queries |
| Career Detail Routes (`/careers/:slug`) | **Slug** (`careerRoleDetails`) | Static TS ([careerRoleDetails.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/data/careerRoleDetails.ts)) | [CareerRolePage.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/CareerRolePage.tsx#L26-L52) | Safe — zero DB `careers` queries |
| Search, Filtering & Static SEO | **Slug** + career title | Static TS (`COMPREHENSIVE_CAREERS`) & build scripts | `scripts/generate-sitemap.cjs`, `check-duplicate-content.cjs` | Safe |
| Career Recommendations Engine | **Slug** (`career_slug`) | Deterministic TS engine ([careers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/analysis_engine/careers.ts#L474)) | [Results.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Results.tsx#L614-L777) | Safe — `career_history` & `shared_results` store JSONB snapshots |
| Saved Careers & Dashboard Bookmarks | **Slug** in UI (`isSaved(slug)`), but **broken DB column/join** | `localStorage` + `public.user_saved_careers` | [useSavedCareers.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/hooks/useSavedCareers.ts#L68-L214), [Dashboard.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Dashboard.tsx#L28-L165) | **BROKEN DB SYNC:** Queries `career_id` and joins `careers(slug, name, category)`. Fails on prod (`career_slug` mismatch + no `careers.slug`) AND fails FK `23503` on clean install! |
| Admin Careers CRUD (`/admin`) | **`car-${Date.now().slice(-4)}` text ID** + `title`, `salary` | `supabase.from('careers')` directly | [Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx#L259-L266) & [L458-L486](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx#L458-L486) | **BROKEN AGAINST PROD SCHEMA:** Sends `car-XXXX` string ID into `uuid` PK and sends missing columns `title`/`salary` while omitting `NOT NULL` `name` & `education`! Root tsconfig `noImplicitAny: false` / `strictNullChecks: false` hid this during `tsc --noEmit`. |
| Supabase Generated Types | **UUID `string` + rich prod schema** | Matches `lsnhzyknfuufscnpixve` | [types.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/integrations/supabase/types.ts) | Authoritative prod representation (`careers`, `user_saved_careers`) |
| Edge Functions (20 total) | None read or write `public.careers` or `user_saved_careers` directly | Verified via codebase scan | `supabase/functions/*/index.ts` | Zero Edge Function schema dependency on `careers` |

---

## 2. Required Paired Application Fixes (Once Strategy A Is Approved)

1. **`src/pages/Admin.tsx` (Careers Tab):**
   - Replace `CareerItem` (`title`, `salary`, manual `car-XXXX` ID) with canonical DB fields (`id` UUID generated server-side by Postgres `gen_random_uuid()`, `name`, `category`, `demand` enum `Very High`/`High`/`Medium`/`Low`, `education`, `salary_entry`, `official_source_url`).
   - Use standard Edge/Supabase UUID lookup `.eq('id', id)` on `update` and `delete`.
2. **`src/hooks/useSavedCareers.ts`:**
   - Replace `.select("career_id, created_at, careers(slug, name, category)")` and `.eq("career_id", ...)` / `.insert({ user_id, career_id: slug })` with canonical `career_slug` queries (`select("id, career_slug, created_at")`, `.insert({ user_id, career_slug: slug })`, `.eq("career_slug", slug)`), resolving display metadata (`title`, `category`) via local static `COMPREHENSIVE_CAREERS` / `careerRoleDetails` lookup (or clean default) so bookmark sync works identically on staging and production!

---

## 3. Edge Function Configuration Recheck (Section 9)

Verified against local [supabase/config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml), source files, and read-only production `supabase functions list --project-ref lsnhzyknfuufscnpixve` (zero production `verify_jwt` edits made; `delete-own-account` remains local-only):

| Function | Gateway JWT (`config.toml` vs Prod) | Application-Level JWT Verification | Authorization Model | Rate-Limit Behavior | Failure Behavior |
|---|---|---|---|---|---|
| `consume-impersonation` | Local `verify_jwt = false` *(Prod v8 drift: `true`)* | None at gateway; validates 122-bit CSPRNG `crypto.randomUUID()` capability token in DB | Token minted strictly by `create-impersonation` (admin/owner JWT); atomic one-time `used=false AND expires_at > now()`, 15m TTL, `UUID_REGEX` target/admin check | **Fail-closed (`closed`)**: `20` req / `300s` per `getTrustedClientIp(req)` | `400` uniform `"Token invalid, already used, or expired"`; `429`/`503` on limiter; `500` safe generic DB error |
| `explain-analysis` | Local `verify_jwt = false` *(Prod v9 drift: `true`)* | Public pre-login capability allowed when `verify_jwt = false`; validates non-null object `body.analysis` | Origin CORS allow-list; deterministic engine works even if AI narration fails | **`emergency_fallback`**: `15` req / `60s` per `getTrustedClientIp(req)` (per-isolate memory fallback on DB outage; requires provider spend caps) | `400`/`422` validation; `503` missing key; `502` on upstream/empty/whitespace provider error; safe JSON only |
| `update-user-profile` | `verify_jwt = true` (matches prod v4) | `admin.auth.getUser(token)` requiring `user.email_confirmed_at` | Verifies `admin`/`owner` in `user_roles`; binds `p_actor_user_id` strictly from JWT `user.id`; allow-lists `display_name`, `phone_number`, `location`, `bio`; ignores spoofed `role`/`email`/`p_actor_user_id`; calls `admin_update_profile_audited` | **Fail-closed (`closed`)**: `20` req / `300s` per verified `user.id` | `401` unverified/bad JWT; `403` non-admin; `413` >4 KB; `400` bad UUID/field; `500` generic safe error |
| `delete-own-account` | `verify_jwt = true` (**NOT in prod**; keep undeployed until post-`20261128200000` staging test) | `supabaseAdmin.auth.getUser(token)` + `getInteractiveAuthTimestampSecs` (`REAUTH_WINDOW_SECS`) | Rejects `owner` (`403`); requires `"DELETE"` + optional 10m single-use confirmation nonce; invalidates impersonation tokens first; deletes `auth.users` before secondary cleanup | **Fail-closed (`closed`)**: `5` req / `600s` per user + 1-use/600s nonce | `403` stale auth/owner; `429`/`503` limiter; `500` on prep/auth failure or explicit partial secondary cleanup failure; HMAC `deletionRef` tombstone (`AUDIT_HASH_SECRET`) |
