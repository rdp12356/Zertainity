# Zertainity — Phase 18 Staging Provisioning & Environment Preflight Report

**Target Staging Environment:** `zertainity-staging` | **Organization:** `wlcetelcbojoredfdyvy` (`zertainity's Org`) | **Region:** `ap-south-1`  
**Production Environment (UNTOUCHED):** `lsnhzyknfuufscnpixve` (`Zertainity`, `ap-northeast-1`, `ACTIVE_HEALTHY`, Postgres `17.6.1.104`)  
**Remote Mutation Status:** **NO REMOTE MUTATIONS PERFORMED** — Stopped at the Phase 18 owner authorization gate.

---

## 1. Read-Only Pre-Flight & Organization Inventory

### Commands Executed (Read-Only)
1. `supabase --version` -> `2.110.0`
2. `supabase projects list` (inspect org projects & confirm no pre-existing `zertainity-staging`)
3. `supabase orgs list` (confirm accessible organizations)

### Observed Organization & Project State
- **Authorized Organizations Accessible via CLI:**
  - `wlcetelcbojoredfdyvy` (`zertainity's Org`) — currently holds `lsnhzyknfuufscnpixve` (`Zertainity`, `ap-northeast-1`, `ACTIVE_HEALTHY`, Postgres `17.6.1.104`, currently linked via `supabase/.temp/project-ref`).
  - `kojlwywkfrdwwtqfvcum` (`rdp12356's Org`) — holds `BellBite` (`djgcvokrvppfvcvdugef`, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres `17.11.0.003`), `Lexora` (`INACTIVE`), `AuraTune` (`INACTIVE`).
  - `zmzebyejixsvzvecxywd` (`SpendWise`) — holds `rdp12356's Project` (`INACTIVE`).
- **Existing Staging Project Check:** Confirmed **no `zertainity-staging` project exists** (`5` projects total account-wide, `2` currently `ACTIVE_HEALTHY`).
- **Region & Compute Note:** `BellBite` in the same CLI account is currently running in `ap-south-1` on Postgres `17.11.0.003` (`postgres_engine: "17"`), confirming `ap-south-1` Postgres 17 availability subject to `wlcetelcbojoredfdyvy` org quota/billing plan confirmation in the Supabase Dashboard.

---

## 2. Proposed Staging Creation Operation (GATED — NOT EXECUTED)

**Authorization Status:** **`BLOCKED BY OWNER AUTHORIZATION`**

When explicitly authorized by the owner after verifying org `wlcetelcbojoredfdyvy` billing capacity, active-project limits (Free tier allows 2 active projects account-wide across orgs unless upgraded), compute cost, and pause behavior in the Supabase Dashboard:

```powershell
# 1. Generate high-entropy staging DB password in local memory (NEVER log, print, or commit)
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$stagingDbPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'

# 2. Provision dedicated staging project in ap-south-1
supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1 --db-password $stagingDbPass

# 3. Record returned 20-char <STAGING_REF> and verify <STAGING_REF> -ne "lsnhzyknfuufscnpixve"
supabase projects list --output json
```

### Rollback Strategy
1. Keep production ref `lsnhzyknfuufscnpixve` isolated; link only `<STAGING_REF>` in staging sessions (`supabase link --project-ref <STAGING_REF>`).
2. If staging migrations or tests fail critically, destroy/reset only `zertainity-staging` (`supabase projects delete <STAGING_REF>`) and remediate locally — zero impact to production.

---

## 3. Staging-Only Environment & Secret Manifest (Names Only — Zero Values)

All secrets on staging MUST be newly generated / staging-scoped and **never** copied from production `lsnhzyknfuufscnpixve`:

| Category | Variable / Secret Name | Purpose & Staging Guardrail |
|---|---|---|
| **Frontend Build (Vercel Preview)** | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Staging Supabase project API URL & anon/publishable key |
| **Frontend Build (Vercel Preview)** | `VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE` | Dedicated staging Sentry DSN/release (or omitted) |
| **Frontend AdSense (OMIT ON STAGING)** | `VITE_ADSENSE_CLIENT_ID` | **MUST be omitted on staging/preview** so AdSense tags never load on non-production hosts |
| **Supabase Edge Secrets (Core Auth/Audit)** | `AUDIT_HASH_SECRET`, `INITIAL_ADMIN_EMAIL`, `ALLOWED_ORIGINS` | New random 32-byte hex HMAC secret; synthetic staging bootstrap email; staging preview origin CSV |
| **Supabase Edge Secrets (Email)** | `RESEND_API_KEY` | Staging-only / test-mode Resend key restricted to synthetic test addresses (`*.example.test`) |
| **Supabase Edge Secrets (LLM)** | `OPENROUTER_KEY_1`..`6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY` | Dedicated low-cap staging keys with **provider-side monthly/daily spend caps enabled** |
| **Supabase Edge Secrets (PDF)** | `PDF_SERVICE_SECRET`, `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL`, `RENDER_TIMEOUT` | New random 32-byte hex secret matching staging PDF hosts only |
| **PDF Microservices (`zertainity-pdf-service/` & `backend/`)** | `PDF_SERVICE_SECRET`, `CORS_ORIGINS`, `MAX_CONCURRENT_RENDERS`, `MAX_PDF_OUTPUT_BYTES`, `RENDER_TIMEOUT`, `PUPPETEER_EXECUTABLE_PATH`, `PDF_LINEARIZE` | Fail-closed secret check (`503`); strict staging CSV `CORS_ORIGINS` (never `*`); `15 MiB` max PDF output; `3` concurrent renders |

**Production Protection Statement:** Zero remote mutations occurred on `lsnhzyknfuufscnpixve`, Cloudflare, Vercel, Resend, or OAuth providers during Phase 18.
