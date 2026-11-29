# Zertainity — Phase 15 Technical Decisions & Epistemic Ledger

Each section separates **Confirmed Facts**, **Recovered Source**, **Static Analysis**, **Inferences**, **Unverified Assumptions**, and **Owner Approval Required**. Zero secret values are recorded.

---

## 1. Admin Profile-Editing & `admin_update_profile_audited` (Tasks 3 & 4)

- **Confirmed Fact**: Live production `public.user_profiles` has RLS `UPDATE` policy `"Users can update their own profile"` (`auth.uid() = id`) and **zero admin UPDATE policies**. Consequently, `Admin.tsx` previously called `supabase.from('user_profiles').update(...)` directly, which silently affected 0 rows for other users without raising an error.
- **Recovered Source**: Both `supabase/functions/update-user-profile` (v4, `verify_jwt: true`) and `public.admin_update_profile_audited(uuid, uuid, jsonb)` (`20261027051607`) were recovered verbatim from production read-only inspection.
- **Static Analysis (RPC Safety)**:
  - `admin_update_profile_audited` runs `SECURITY DEFINER` with `SET search_path TO ''`, schema-qualifies every object (`pg_catalog.*`, `public.user_roles`, `public.app_role`, `public.user_profiles`, `public.audit_log`), and grants `EXECUTE` strictly to `postgres` and `service_role`.
  - **Actor Identity Trust**: An attacker cannot forge `p_actor_user_id` directly because client roles (`anon`/`authenticated`) have zero `EXECUTE` privilege on the RPC, and `update-user-profile` derives `p_actor_user_id: user.id` strictly from verified JWT (`admin.auth.getUser(token)`), ignoring any actor ID in request JSON.
  - **Allow-list & Audit Guarantees**: Strictly allow-lists `display_name`, `phone_number`, `location`, `bio` (strings <= 200 / 2000 or JSON `null`); enforces `ROW_COUNT = 1` (`P0002`); audit-log insert runs in the same SQL transaction so profile update and audit event commit or roll back atomically.
- **Completed Local Changes**: Restored `supabase/functions/update-user-profile/index.ts` (added fail-closed rate limiting `20/300s` per `user.id` and JSON parse hardening), added `[functions.update-user-profile]` to `supabase/config.toml`, added `'update-user-profile': 'closed'` to `_shared/rate-limit.ts`, added `src/lib/adminUserProfile.ts`, and rewired `Admin.tsx` `handleSaveUserProfile`.
- **Owner Approval Required**: Deploying `20261027051607` (when provisioning staging) and deploying updated `update-user-profile` + frontend bundle.

---

## 2. `verify_jwt` Configuration Drift (Task 5)

| Function | Local `config.toml` | Remote Live | Recommended Target Policy & Rationale |
|---|---|---|---|
| `consume-impersonation` | `false` | `true` | **Keep `false` (Verify in staging — `REQUIRES STAGING TEST`)**: Edge Function implements cryptographic one-time token consumption against `impersonations` (`FORCE ROW LEVEL SECURITY` / `service_role`) plus fail-closed `20/300s` IP rate limiting and strict UUID validation after rejecting null `admin_id`/`target_user_id`. Keeping Kong `verify_jwt = false` enables unauthenticated/target redemption flows; however, if the planned impersonation UX *only* runs inside an already-authenticated admin tab (e.g., reading `z_impersonate_*` keys as `App.tsx` checks `session.user`), setting `verify_jwt = true` + verifying admin JWT inside `consume-impersonation` would strictly harden it further (`REQUIRES STAGING TEST`). |
| `explain-analysis` | `false` | `true` | **Requires Owner Cost vs. Access Decision (`REQUIRES STAGING TEST`)**: Frontend `performCareerAnalysis` (`src/analysis_engine/api.ts`) is designed to work optionally during assessment result calculation (`Results.tsx` does not mandate login beforehand), and `explain-analysis/index.ts` does not read `auth.getUser()`. Under local `verify_jwt = false`, pre-login assessment users can receive AI narration, **but** anyone on the internet can hit the endpoint with no JWT and spend `OPENROUTER_KEY_1` up to `15 req/min`. Also note `api.ts` reads `explanationData?.explanation` while `explain-analysis` returns `{ success: true, narrative }` (contract mismatch flagged for fix). |

---

## 3. `update-user-role` & Edge Error Handling (Task 6)

- **Static Analysis & Fix**: Fixed [update-user-role/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/update-user-role/index.ts) so auth (`401`), owner-role checks (`403`/`500`), UUID/role validation (`400`), self-modification guard (`400`), DB mutation failures (`500`), and unexpected errors (`500`) return clean explicit statuses without leaking internal database error strings, and switched audit IP logging to `getTrustedClientIp(req)`.
- **Unverified Assumption / Future Alignment**: Production `20261027051607` also created `public.owner_replace_user_role(...)` for atomic role swap + audit log; current `update-user-role/index.ts` still deletes/inserts `user_roles` + inserts `audit_log` separately. Migrating `update-user-role` to call `owner_replace_user_role` is recommended post-October-migration reconciliation.

---

## 4. Revalidation of November Migrations Against Recovered October Schema (Task 7)

- **`20261128000000_harden_storage_monitoring_rpcs.sql`**:
  - **Confirmed Object Compatibility**: Production still retains `clear_educational_data()` (restricted in Oct `20261025202854`, dropped cleanly in `20261128000000`).
  - **Real Authorization Defect Identified in `get_db_size()`**: In local `20261128000000`, `EXECUTE` is granted to `authenticated, service_role`, yet the function body enforces `IF NOT (public.is_owner(auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role))`. Under recovered `20261026130151`, `is_owner` and `has_role` return `FALSE` whenever `auth.uid()` is `NULL`. Therefore, **`service_role` calls without a user JWT will fail with `42501` despite having `GRANT EXECUTE`**. Since zero `service_role` Edge Functions call `get_db_size()`, do **not** broaden access casually; choose between (a) revoking `service_role` execute grant from `get_db_size()` or (b) adding an explicit `current_user = 'service_role'` guard only if backend maintenance calls are planned (Owner Decision).
- **`20261128100000_distributed_rate_limiting.sql`**:
  - No object collisions with recovered October migration `20261026143602` (`api_request_limits` / `consume_ai_quota`). Production currently lacks `rate_limit_log`.
- **`20261128200000_fix_fk_cascades_for_account_deletion.sql`**:
  - Confirmed safe against all live `public` column types (`uuid`) and live non-PII orphan counts (`0` orphans on production across all 7 FK paths). All FK changes (`SET NULL` on 6 cols, `CASCADE` on `career_history.user_id`) align with recovered schema and Edge Function behavior.
  - **Static SQL Execution Caveat**: Still **`NOT TESTED — ENVIRONMENT UNAVAILABLE`** on live PostgreSQL 17 due to missing local Docker/`psql`.

---

## 5. Rate Limiting, Proxy Headers & LLM Cost Controls (Task 9)

- **Trusted Proxy Header Security (`getTrustedClientIp`)**: Trusting `cf-connecting-ip` → `x-real-ip` → rightmost `x-forwarded-for` assumes Supabase's Deno Edge gateway strips or overwrites client-supplied `cf-connecting-ip` and `x-real-ip` headers. **Status**: **Unverified Assumption (`REQUIRES STAGING TEST`)**. Do not rely solely on `cf-connecting-ip` on unverified proxy paths without testing a spoofed-header request on `zertainity-staging`.
- **LLM Emergency Fallback Cost Multiplication**: Both `support-chat` (`10/60s` IP) and `explain-analysis` (`15/60s` IP) fall back to per-isolate `Map` buckets during DB outages, multiplying maximum allowed LLM calls by `N` Deno isolates (up to `OPENROUTER_KEY_1..6` → `NVIDIA_API_KEY` → `GEMINI_API_KEY` in `support-chat`). Policy retained without unapproved weakening; recommend tightening `explain-analysis` (JWT or lower cap) after evaluating staging load & API budget caps.
- **`cleanup_rate_limit_log()` Scheduling**: Opportunistic ~2% inline delete (`LIMIT 200`, older than `1h`) does not clear burst backlogs during idle periods. Recommend scheduling `SELECT public.cleanup_rate_limit_log();` hourly via `pg_cron` (`service_role` only) once staging/production DB migrations are deployed.
