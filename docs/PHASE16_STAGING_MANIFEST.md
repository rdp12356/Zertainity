# Zertainity — Phase 16 Staging Configuration Manifest & Pre-Staging Readiness Report

**Status**: Pre-Staging Remediation Complete Locally — **STOPPED AT OWNER AUTHORIZATION GATE**  
**Staging Target**: `zertainity-staging` | **Organization**: `wlcetelcbojoredfdyvy` | **Region**: `ap-south-1`  
**Production Target (UNTOUCHED)**: `lsnhzyknfuufscnpixve` (`Zertainity`, `ap-northeast-1`, `ACTIVE_HEALTHY`, Postgres `17.6.1.104`)  
**Decision Gate**: **`NO-GO FOR PRODUCTION`** | **Staging Creation**: Awaiting explicit owner authorization + billing/quota check.

---

## 1. Security & Architecture Audits Completed in Phase 16

### 1.1 `consume-impersonation` JWT & Token Security Design (Task 4)
- **`verify_jwt = false` (`supabase/config.toml`)**: Validated intentionally. Although `create-impersonation` requires an authenticated admin/owner JWT (`verify_jwt = true` + `auth.getUser` + role verification), `consume-impersonation` is configured with `verify_jwt = false` in `supabase/config.toml` so impersonation handoff flows work without requiring the admin's active bearer token on consumption, relying instead on bearer capability token validation in `supabase/functions/consume-impersonation/index.ts`.
  - **Note on production history**: Earlier phases observed remote config drift before deployment alignment; staging/prod deployment MUST deploy with `supabase/config.toml` (`verify_jwt = false` for `consume-impersonation`).
- **Token Entropy & Lifecycle (`create-impersonation/index.ts` & `consume-impersonation/index.ts`)**:
  - `create-impersonation`: Generates `crypto.randomUUID()` (UUIDv4, 122 bits of CSPRNG entropy), sets `expires_at` to 15 minutes (`Date.now() + 15 * 60 * 1000`), and applies distributed fail-closed rate limiting (`10` tokens / `300s`).
  - `consume-impersonation`:
    - Rate limited (`20` requests / `300s` per `getTrustedClientIp(req)`, **closed** failure mode -> `503` on DB limiter outage).
    - Atomic one-time consume via `UPDATE public.impersonations SET used = true WHERE token = rawToken AND used = false AND expires_at > now()`, preventing concurrent replay.
    - Returns identical HTTP `400` (`"Token invalid, already used, or expired"`) for expired, replayed, invalid, or null-FK tokens (`UUID_REGEX` check on `target_user_id` & `admin_id`).
    - Records `impersonation_started` in `audit_log` with `ip_address: clientIp`.
- **Live E2E Staging Verification**: **`REQUIRES STAGING TEST`** — verify unauthenticated POST with expired/replayed/random token returns `400`, atomic concurrent consume succeeds at most once, and `verify_jwt = false` behavior matches `supabase/config.toml`.

### 1.2 Edge Function Fleet Error-Leak & PII Log Remediation (Task 5)
- Audited all 20 Edge Functions (`analyze`, `check-admin-exists`, `consume-impersonation`, `create-impersonation`, `delete-own-account`, `delete-user`, `explain-analysis`, `export-users`, `generate-pdf`, `invite-user`, `list-users`, `resend-invite`, `send-notification`, `setup-admin`, `support-chat`, `suspend-user`, `test-email-sender`, `unsuspend-user`, `update-user-profile`, `update-user-role`) plus `_shared/cors.ts` and `_shared/rate-limit.ts`.
- Verified **0** Edge Functions return raw exception `.message`, stack traces, `SUPABASE_SERVICE_ROLE_KEY`, or OpenRouter/Resend secrets in HTTP responses (`adminProfileAndRole.test.ts` regex + `explainAnalysisContract.test.ts` assertions).
- **Phase 16 PII Log Cleanup**: Redacted raw recipient email addresses (`normalizedEmail`, `to`, full Resend payload echo) from `console.log` statements in `supabase/functions/invite-user/index.ts` and `supabase/functions/send-notification/index.ts`, replacing them with actor `user.id`, created `userId`, and `emailResponse?.data?.id`.

### 1.3 Admin Profile Editing Architecture (`update-user-profile`) (Task 6)
- **Architecture**: `src/lib/adminUserProfile.ts` -> `supabase/functions/update-user-profile/index.ts` -> `public.admin_update_profile_audited(p_actor_user_id, p_target_user_id, p_changes)`.
- **Verified Controls**:
  - Frontend enforces Zod bounds and keeps the modal open with a toast if backend returns an error (`src/security/adminProfileAndRole.test.ts`).
  - Edge Function requires JWT with verified email (`email_confirmed_at`), verifies `admin`/`owner` role, applies distributed fail-closed rate limiting, allow-lists only `display_name`, `phone_number`, `location`, and `bio`, ignores spoofed `role` / `email` / `p_actor_user_id`, and binds `p_actor_user_id` strictly from verified JWT `user.id`.
  - Audited RPC `20261027051607_handoff_remediation_20261027.sql` restricts `EXECUTE` to `service_role` only.

### 1.4 Rate-Limiting & LLM Cost-Control Strategy (Task 8)
- **Current Dual Mechanism Inventory**:
  1. `_shared/rate-limit.ts` + `20261128100000_distributed_rate_limiting.sql`: `public.rate_limit_log` (`FORCE RLS`), `check_rate_limit()` (uses `pg_advisory_xact_lock`, checks sliding window before inserting so blocked floods do not bloat `rate_limit_log`), and `cleanup_rate_limit_log(_max_age_secs DEFAULT 3600)` (`service_role` only).
  2. `20261026143602_durable_ai_api_rate_limits.sql`: `public.api_request_limits` + `consume_ai_quota()` (currently unreferenced by Edge Functions; candidate for consolidation or retirement post-staging).
- **Client IP Extraction (`getTrustedClientIp`)**: Prioritizes `cf-connecting-ip`, then `x-real-ip`, then rightmost `x-forwarded-for`, rejecting malformed strings (`"unknown"` fallback).
- **Public AI Endpoints (`emergency_fallback` vs `closed` Trade-off)**:
  - `support-chat` (`10` req / `60s`, max `20` messages, max `8000` total chars, `max_tokens: 512`) and `explain-analysis` (`15` req / `60s`) currently use `emergency_fallback` in `RESOURCE_FAILURE_POLICY` (availability over DB outage blocking).
  - **Known Trade-off / Risk**: During a Postgres outage OR distributed multi-IP / bot bursts, per-isolate in-memory `emergencyBuckets` does not coordinate across Edge isolates, so `OPENROUTER_KEY_1`–`6`, `NVIDIA_API_KEY`, and `GEMINI_API_KEY` could accrue uncoordinated spend unless provider-side caps are active.
  - **Recommended Controls for Staging/Production Hardening**:
    1. Configure **hard monthly/daily provider spend caps** directly on OpenRouter (`OPENROUTER_KEY_1..6`), NVIDIA NIM, and Gemini API keys before opening public traffic.
    2. Schedule `public.cleanup_rate_limit_log(3600)` hourly via `pg_cron` (or a scheduled Edge trigger) to bound `rate_limit_log` size.
    3. Add global daily/hourly AI budget circuit-breaker counters (or daily token quota per IP/user) if public unauthenticated access remains enabled on `explain-analysis` and `support-chat`.
    4. Keep `support-chat` static fallback (`callLLMWithFallback` final branch) active when spend caps trigger upstream `402`/`429`.

---

## 2. Complete Staging Configuration Manifest (`zertainity-staging`)

### 2.1 Supabase Project & Database Scope
- **Org**: `wlcetelcbojoredfdyvy` (Existing active project: `lsnhzyknfuufscnpixve` `ACTIVE_HEALTHY`; also account-wide Free tier caps active projects across all orgs — live `supabase projects list` shows 2 active projects across orgs: `Zertainity` in `wlcetelcbojoredfdyvy` and `BellBite` in `kojlwywkfrdwwtqfvcum` -> **confirm org billing plan allows a 3rd active project before creating `zertainity-staging`**).
- **Migrations**: `42` executable files in `supabase/migrations/` (`20251020091955` through `20261128200000`, including 9 promoted October migrations; full catalog & SHA-256 hashes in [PHASE16_MIGRATION_CHAIN_REPORT.md](./PHASE16_MIGRATION_CHAIN_REPORT.md)).
  - **Held Blocker**: `20261025202854_lock_down_public_education_data_and_destructive_rpc.sql` remains in `docs/recovered-migrations-202610/` until owner approves adding prerequisite `CREATE OR REPLACE VIEW` statements for `grouped_colleges` and `grouped_schools`.
  - **Local DB Status**: `NOT TESTED — ENVIRONMENT UNAVAILABLE` (no `docker`/`psql` on host). First validation must run against local Docker or isolated `zertainity-staging` before any feature testing.
- **Storage Buckets**: Provision `import-files` if admin CSV/import workflows are tested on staging (missing from SQL migrations).

### 2.2 Edge Functions (`20` total) & `verify_jwt` Map (`supabase/config.toml`)
- `verify_jwt = true` (`15`): `invite-user`, `resend-invite`, `setup-admin`, `update-user-role`, `delete-user`, `send-notification`, `suspend-user`, `unsuspend-user`, `export-users`, `generate-pdf`, `create-impersonation`, `list-users`, `test-email-sender`, `delete-own-account`, `update-user-profile`.
- `verify_jwt = false` (`5`): `check-admin-exists`, `support-chat`, `analyze` (deprecated 410 stub), `explain-analysis`, `consume-impersonation`.

### 2.3 Required Staging Secrets & Environment Variables (Names Only — Never Reuse Prod Secrets)
- **Supabase Edge Function Secrets** (`supabase secrets set --project-ref <STAGING_REF>`):
  - `AUDIT_HASH_SECRET` (new random 32-byte hex; required for HMAC tombstones in `delete-own-account`)
  - `PDF_SERVICE_SECRET` (new random 32-byte hex; shared only with staging PDF services)
  - `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL`, `RENDER_TIMEOUT`
  - `INITIAL_ADMIN_EMAIL` (synthetic staging admin email for `setup-admin`)
  - `ALLOWED_ORIGINS` (staging Vercel Preview URL + local `http://localhost:5173` if needed for browser testing)
  - `OPENROUTER_KEY_1` (low-limit test key for `explain-analysis` & `support-chat`), optional `OPENROUTER_KEY_2..6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY`
  - `RESEND_API_KEY` (Resend test mode or sandboxed domain key; avoid emailing real students)
- **Frontend (Vercel Preview Build Vars)**:
  - `VITE_SUPABASE_URL` (staging API URL), `VITE_SUPABASE_PUBLISHABLE_KEY` (staging anon key)
  - `VITE_SENTRY_DSN` (staging DSN or unset), `VITE_SENTRY_RELEASE`
  - **Omit `VITE_ADSENSE_CLIENT_ID`** on staging/preview so AdSense does not log preview domains.
- **PDF Services (`zertainity-pdf-service/` Node + `backend/` FastAPI)**:
  - `PDF_SERVICE_SECRET` (matching staging Edge secret)
  - `CORS_ORIGINS` (staging origin CSV only; never `*`)
- **Auth & OAuth Providers (Staging Auth Settings)**:
  - Site URL: staging Vercel preview URL; Redirect URLs: staging `/auth` and `/reset-password` URLs; separate OAuth client credentials if Google OAuth is enabled on staging.
- **Synthetic Test Accounts (No Production PII)**:
  - `staging-owner@example.test`, `staging-admin@example.test`, `staging-editor@example.test`, `staging-student@example.test`.

### 2.4 Staging Creation Command — STOPPED AT AUTHORIZATION GATE
Do **NOT** execute until the owner confirms org `wlcetelcbojoredfdyvy` billing capacity (2 active projects already running account-wide) and authorizes creation:

```powershell
# 1. Generate high-entropy staging DB password in memory (never commit or log)
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$stagingDbPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'

# 2. Create staging project (ap-south-1)
supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1 --db-password $stagingDbPass

# 3. Verify creation & capture 20-char <STAGING_REF> (MUST NOT be lsnhzyknfuufscnpixve)
supabase projects list --output json
```

### 2.5 Staging Rollback Plan
1. Keep production ref `lsnhzyknfuufscnpixve` unlinked (`supabase link --project-ref <STAGING_REF>` only).
2. If migration push fails on staging, reset/delete `zertainity-staging` (`supabase projects delete <STAGING_REF>`) after fixing migrations locally — zero impact to production.
