# Zertainity — Phase 18 Owner Decisions & Authorization Packet

**Current Gate Status:** **`READY FOR OWNER STAGING APPROVAL — NO REMOTE CHANGES`**  
**Production Target (`lsnhzyknfuufscnpixve`):** Strictly protected — **NO-GO FOR PRODUCTION** until all gates below and Phase 18/19 staging validations complete.

---

## Decision 1: Authorize Staging Creation & Billing (`zertainity-staging`) — `BLOCKED BY OWNER AUTHORIZATION`

Read-only inventory confirmed zero existing staging projects and **2 currently `ACTIVE_HEALTHY` projects account-wide** (`Zertainity` in org `wlcetelcbojoredfdyvy`, `BellBite` in org `kojlwywkfrdwwtqfvcum`), plus 3 `INACTIVE` projects.

**Owner Verification Required in Supabase Dashboard (Org `wlcetelcbojoredfdyvy`):**
1. Confirm active-project quota / plan tier allows creating `zertainity-staging`.
2. Confirm monthly compute pricing in `ap-south-1`, pause/inactivity behavior, and backup retention.

**Exact Provisioning Command (DO NOT RUN WITHOUT EXPLICIT OWNER APPROVAL):**
```powershell
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$stagingDbPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'

supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1 --db-password $stagingDbPass
supabase projects list --output json
```

---

## Decision 2: `public.careers` Schema Parity vs `Admin.tsx` Contract

Inspection of [Admin.tsx](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/pages/Admin.tsx#L458-L471) alongside production `pg_attribute` and clean-install SQL uncovered a functional divergence:
- **Clean Install (`20260423000002` + `20260425045016`):** `public.careers` has `id text`, `title`, `name`, `slug`, `salary`, `demand`, `education`, `official_source_url`, `tagline`..`entrance_exams`. `Admin.tsx` (`handleSaveCareer`) inserts `id: 'car-' + ...`, `title`, `category`, `salary`, `demand` — matching clean install.
- **Production (`lsnhzyknfuufscnpixve`):** `public.careers` has `id uuid` (`NOT NULL`), `name` (`NOT NULL`), `demand` (`NOT NULL`), `education` (`NOT NULL`), and **no** `title` or `salary` columns. Calling `handleSaveCareer` against production fails (`invalid input syntax for type uuid` / missing columns).
- **Non-Blocking Columns:** `careers.last_verified_at`, `exams.last_verified_at`, and storage bucket `import-files` have zero references in app or Edge Function code.

**Owner Decision Needed:** Decide whether staging/production should standardize `careers` on clean-install `text`+`title`/`salary` or migrate `Admin.tsx` + a forward SQL migration to the production `uuid`/`name`/`salary_entry` schema.

---

## Decision 3: Staging Secrets, Gateway JWT & LLM Spend Caps

1. **Provision Fresh Staging Secrets (Zero Prod Reuse):** Distinct `AUDIT_HASH_SECRET`, `PDF_SERVICE_SECRET`, `INITIAL_ADMIN_EMAIL` (`staging-owner@example.test`), staging Vercel Preview `ALLOWED_ORIGINS` / `CORS_ORIGINS`, sandbox `RESEND_API_KEY`, and low-cap `OPENROUTER_KEY_1..6` / `NVIDIA_API_KEY` / `GEMINI_API_KEY`.
2. **AdSense Exclusion:** Leave `VITE_ADSENSE_CLIENT_ID` **unset** in staging Vercel Preview builds.
3. **Provider-Side LLM Caps:** Configure hard daily/monthly provider spend caps before opening `explain-analysis` / `support-chat` traffic (local per-isolate `emergency_fallback` cannot cap multi-isolate bursts).
4. **Gateway `verify_jwt = false` Confirmation:** Confirm deploying staging using [config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml) (`consume-impersonation` and `explain-analysis` set to `verify_jwt = false`), overriding production's `verify_jwt: true` drift.
5. **Account Self-Deletion (`delete-own-account`):** Keep undeployed in production until post-`20261128200000` staging E2E cascade tests pass.

---

## Decision 4: Separate Cloudflare Production Remediation Action Plan (`BLOCKED BY OWNER AUTHORIZATION`)

Carried forward untouched across Phases 12–18:
- Public routes & `/ads.txt` / `/sitemap.xml` / `/llms.txt` return HTTP `403` with `Cf-Mitigated: challenge`.
- Cloudflare Managed `robots.txt` overrides origin policy.
- Canonical `https://zertainity.in/*` -> `https://www.zertainity.in/*` redirect remains unverified.

**Separate Owner Checklist:**
1. Open Cloudflare Security -> Events for `zertainity.in` / `www.zertainity.in` and inspect the Ray IDs triggering `Cf-Mitigated: challenge`.
2. Identify whether the trigger is Free Bot Fight Mode, Security Level, Browser Integrity Check, or a Custom WAF Rule *(Custom WAF Skip rules do **not** bypass Free Bot Fight Mode)*.
3. Remediate only the confirmed offending challenge setting without disabling TLS/DDoS protection.
4. Disable Managed `robots.txt` override so origin [robots.txt](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/public/robots.txt) is served directly.
5. Verify apex-to-`www` `301` redirect and test HTTP `200` on `/`, `/ads.txt`, `/robots.txt`, and `/sitemap.xml` from an external network **before** any AdSense or Google crawl readiness claim.
