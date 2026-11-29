# Zertainity — Staging Setup & Isolated PostgreSQL Validation Runbook

> [!CAUTION]
> Never link production (`lsnhzyknfuufscnpixve`) into staging commands, never copy production student PII into staging, and never execute `supabase db push` or project creation without explicit owner authorization and quota verification.

---

## 1. Staging Project Prerequisites & Quota Verification

1. **Confirm Billing & Active Slots (Supabase Dashboard → Organization `wlcetelcbojoredfdyvy`)**:
   - Verify org plan tier, active-project limit (note account-wide Free tier caps at 2 active projects across orgs unless upgraded), whether inactive projects count toward caps, availability of `ap-south-1` (Mumbai), and monthly compute cost.
2. **Generate High-Entropy Staging DB Password (local memory only; never commit or log)**:
   ```powershell
   $bytes = New-Object byte[] 24
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   $stagingDbPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'
   ```
3. **Create Staging Project (when approved)**:
   ```powershell
   supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1 --db-password $stagingDbPass
   supabase projects list --output json
   ```
   Capture the new 20-character `<STAGING_REF>` and confirm `<STAGING_REF> != lsnhzyknfuufscnpixve`.

---

## 2. Schema Parity Prerequisite (Remote-Only `202610*` Migrations)

Before pushing migrations cleanly to a fresh staging database:
- Live production `lsnhzyknfuufscnpixve` contains 10 migrations from `20261025202854` through `20261027051607` (including `admin_update_profile_audited` used by remote-only Edge Function `update-user-profile` v4) that are not in local `supabase/migrations/`.
- Reconcile those historical migrations (`supabase db pull` into a clean branch after approval) OR explicitly decide whether to retire `update-user-profile` before deploying to staging.

---

## 3. Isolated Local PostgreSQL Validation (Before Remote Push)

Requires Docker Desktop (or local PostgreSQL 17 server + `psql`):

```powershell
# 1. Start disposable local PostgreSQL 17 instance (no network link to production)
docker run --rm -d --name pg-zertainity-val -e POSTGRES_PASSWORD=postgres -p 54329:5432 postgres:17

# 2. Apply migrations in chronological order (`20251020*` .. `20261128000000`, `20261128100000`, `20261128200000`)
#    (Ensure Supabase `auth.users` & role stubs exist first or use `supabase db reset` inside a Docker-enabled workspace)

# 3. Execute verification suite (tests Migration 1 RPC ACLs, Migration 2 RLS/locks/bloat/cleanup, Migration 3 FKs/cascades)
psql postgresql://postgres:postgres@127.0.0.1:54329/postgres -v ON_ERROR_STOP=1 -f scripts/validate-migrations.sql

# 4. Verify idempotent re-execution of Migration 3
psql postgresql://postgres:postgres@127.0.0.1:54329/postgres -v ON_ERROR_STOP=1 -f supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql

# 5. Cleanup container
docker rm -f pg-zertainity-val
```

---

## 4. Staging Secret Configuration (`--project-ref <STAGING_REF>`)

Generate distinct staging-only secrets (never reuse production keys):

```bash
# Generate distinct 256-bit hex secrets locally
openssl rand -hex 32   # use for AUDIT_HASH_SECRET
openssl rand -hex 32   # use for PDF_SERVICE_SECRET (shared with staging PDF services only)
```

Set via CLI without touching production `lsnhzyknfuufscnpixve`:

```powershell
supabase secrets set --project-ref <STAGING_REF> `
  AUDIT_HASH_SECRET="<staging-hmac-secret>" `
  PDF_SERVICE_SECRET="<staging-pdf-secret>" `
  PRIMARY_PDF_SERVICE_URL="<staging-node-pdf-url>/generate-pdf" `
  FALLBACK_PDF_SERVICE_URL="<staging-fastapi-pdf-url>/generate-pdf" `
  RENDER_TIMEOUT="15000" `
  RESEND_API_KEY="<staging-or-test-mode-resend-key>" `
  INITIAL_ADMIN_EMAIL="<synthetic-staging-admin-email>" `
  ALLOWED_ORIGINS="https://<vercel-preview-domain>,http://localhost:8080" `
  OPENROUTER_KEY_1="<staging-openrouter-key>"

# Verify secret presence (prints names & SHA-256 digests only, never values)
supabase secrets list --project-ref <STAGING_REF>
```

---

## 5. Migration Order & Edge Function Deployment Order

**Preserve Production Link**: Never overwrite `supabase/.temp/project-ref` inside the main repository; run `supabase db push --db-url "postgresql://postgres:<stagingDbPass>@db.<STAGING_REF>.supabase.co:5432/postgres"` from an isolated temporary copy/worktree.

1. **Database Migrations**:
   - Apply historical schema migrations chronologically (`20251020091955` … `20260821000000`, plus reconciled `202610*`), then:
     1. `20261128000000_harden_storage_monitoring_rpcs.sql`
     2. `20261128100000_distributed_rate_limiting.sql`
     3. `20261128200000_fix_fk_cascades_for_account_deletion.sql`
2. **Edge Functions (`supabase functions deploy <fn> --project-ref <STAGING_REF>`)**:
   - Note: `verify_jwt` flags come from `supabase/config.toml` (`check-admin-exists`, `support-chat`, `analyze`, `explain-analysis`, `consume-impersonation` = `false`; all 14 other local functions = `true`):
     1. Core/Bootstrap: `check-admin-exists`, `setup-admin`
     2. Student/Public: `support-chat`, `explain-analysis`, `generate-pdf`, `delete-own-account`, `analyze`
     3. Admin/Operations: `create-impersonation`, `consume-impersonation`, `list-users`, `export-users`, `invite-user`, `resend-invite`, `suspend-user`, `unsuspend-user`, `update-user-role`, `delete-user`, `send-notification`, `test-email-sender`

---

## 6. Auth, OAuth, CORS, Vercel Preview & PDF Service Configuration

- **Supabase Staging Auth (`<STAGING_REF>` Dashboard → Authentication → URL Configuration)**:
  - **Site URL**: `https://<vercel-preview-domain>`
  - **Redirect URLs**:
    - `https://<vercel-preview-domain>/`
    - `https://<vercel-preview-domain>/reset-password`
    - `https://<vercel-preview-domain>/settings?reauth=delete`
- **OAuth Callbacks (Google & GitHub dev apps)**:
  - Callback URI: `https://<STAGING_REF>.supabase.co/auth/v1/callback`
- **CORS (`ALLOWED_ORIGINS` & `CORS_ORIGINS`)**:
  - Set both Supabase Edge `ALLOWED_ORIGINS` and PDF microservices `CORS_ORIGINS` strictly to `https://<vercel-preview-domain>` (never `*`).
- **Vercel Preview Env Vars (`Preview` scope only)**:
  - `VITE_SUPABASE_URL=https://<STAGING_REF>.supabase.co`
  - `VITE_SUPABASE_PUBLISHABLE_KEY=<staging-anon-key>`
  - **Omit** `VITE_ADSENSE_CLIENT_ID` on staging so AdSense does not load on preview URLs.
  - Optional: `VITE_SENTRY_DSN=<dsn>`, `VITE_SENTRY_RELEASE=zertainity@staging`.
- **Staging PDF Microservices (`zertainity-pdf-service/` & `backend/`)**:
  - Set `PDF_SERVICE_SECRET` matching Edge Function secret, `CORS_ORIGINS=https://<vercel-preview-domain>`, `MAX_CONCURRENT_RENDERS=3`, `RENDER_TIMEOUT=25000`.
- **Email & Synthetic Test Accounts**:
  - Restrict test notifications to owner-controlled inbox (`test-email-sender` already restricts recipients to `@zertainity.in`). Use synthetic accounts only (`staging-owner@...`, `staging-student-delete-test@...`).

---

## 7. Verification & Rollback Procedure

- **Post-Deploy Staging Smoke Checklist**:
  1. Test Google/GitHub login + password reset + `?reauth=delete` interactive reauth flow.
  2. Test `Admin.tsx` → `delete-user` (both owner deleting non-owner synthetic account and admin blocked `403`, plus impersonation invalidation).
  3. Test `delete-own-account` on synthetic student verifying `career_history` deletion, `impersonations` `SET NULL` + invalidation, and `shared_results`/`analysis_results` cleanup.
  4. Test `support-chat` / `explain-analysis` burst (`429`) & `cf-connecting-ip` behavior behind live Supabase edge gateway.
  5. Test `generate-pdf` end-to-end against staging Puppeteer/FastAPI PDF services.
- **Rollback**:
  - Delete or pause Vercel Preview deployment; re-run `supabase projects delete <STAGING_REF>` only after confirming `<STAGING_REF> != lsnhzyknfuufscnpixve`. Production remains completely isolated.
