# Zertainity — Phase 17 Owner Approval & Action Packet

**Status:** All local preflight analysis complete. Zero remote changes made.  
**Owner Action Required:** Review and authorize each gate below before Phase 18 execution begins.

---

## Gate 1: Supabase Organization Quota, Billing & Project Creation (`zertainity-staging`)

Read-only inspection (`supabase projects list`) shows **2 active Supabase projects already running account-wide**:
- `lsnhzyknfuufscnpixve` (`Zertainity`) — Org `wlcetelcbojoredfdyvy`, `ap-northeast-1`, `ACTIVE_HEALTHY`
- `djgcvokrvppfvcvdugef` (`BellBite`) — Org `kojlwywkfrdwwtqfvcum`, `ap-south-1`, `ACTIVE_HEALTHY`
*(Plus 3 `INACTIVE` projects across other orgs.)*

**Owner Dashboard Verification Required Before Running Command:**
1. Organization `wlcetelcbojoredfdyvy` billing plan & active-project slot limit.
2. Whether creating `zertainity-staging` in `ap-south-1` triggers a new monthly compute charge.
3. Confirmation of `ap-south-1` compute availability, pause/resume rules, storage/egress pricing, and backup retention.

**Exact Command (DO NOT RUN WITHOUT OWNER APPROVAL — keep DB password in memory only):**
```powershell
$bytes = New-Object byte[] 24
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$stagingDbPass = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'A'

supabase projects create zertainity-staging --org-id wlcetelcbojoredfdyvy --region ap-south-1 --db-password $stagingDbPass
supabase projects list --output json
```

---

## Gate 2: Schema Parity & Clean-Install Decisions

1. **Staging Push of `44` Migrations (`20251020091955`..`20261128200000`):** Includes Phase 17 prerequisite [20261025202700_create_grouped_education_views.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261025202700_create_grouped_education_views.sql) and promoted `20261025202854`.
2. **Production Migration History Alignment (Future Production Phase Only):** `20261025202700` creates objects that already exist out-of-band on `lsnhzyknfuufscnpixve`. Do **not** blindly run `20261025202700` against production; instead record `supabase migration repair --status applied 20261025202700` before eventually pushing `20261128*`.
3. **Optional Non-Blocking Parity Items (Owner Choice):**
   - `public.careers.last_verified_at` & `public.exams.last_verified_at` (`timestamptz DEFAULT now()`) exist in prod (`0` current code/migration refs). Approve a tiny forward migration if full column parity is desired.
   - `public.careers.id`: `text` on fresh install (`20260423000002`) vs `uuid` in prod / `20260731000000`. Decide whether to align to `uuid` on clean installs.
   - `import-files` storage bucket: exists in prod (`public: true`), absent from SQL. Decide whether staging needs `import-files` (prefer private + MIME/size limits).

---

## Gate 3: Edge Function & LLM Cost-Control Decisions

1. **`verify_jwt = false` Gateway Alignment on `consume-impersonation` & `explain-analysis`:** Production currently shows `verify_jwt: true` drift on both functions vs. `verify_jwt = false` in [config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml). Approve deploying staging with `config.toml` (`false`) so one-time capability-token handoff and pre-login AI narration work as designed.
2. **LLM Spend-Cap Requirement (`explain-analysis` & `support-chat`):** Both endpoints intentionally use `emergency_fallback` per-isolate rate limiting for student availability during DB outages. Approve **mandatory provider-side spend caps** on `OPENROUTER_KEY_1..6`, `NVIDIA_API_KEY`, and `GEMINI_API_KEY` (or instruct switching `RESOURCE_FAILURE_POLICY` to `'closed'` before public launch).
3. **Rate-Limit Table Consolidation & Scheduled Cleanup:** Decide post-staging whether to schedule `public.cleanup_rate_limit_log(3600)` hourly via `pg_cron` and drop legacy unused `api_request_limits` / `consume_ai_quota()`.
4. **`delete-own-account` Rollout:** Keep **undeployed on production** until validated end-to-end on staging **after** `20261128200000` FK cascades are applied.

---

## Gate 4: Cloudflare Public-Access & AdSense Remediation Checklist (Prod Blocker Retained from Phases 12–16)

Do **not** deploy Cloudflare changes here. Use this owner checklist directly in the Cloudflare Dashboard for `zertainity.in` / `www.zertainity.in`:

1. **Inspect Security Events & Ray IDs:** Filter Cloudflare Dashboard -> Security -> Events for HTTP `403` / `Cf-Mitigated: challenge` on `https://www.zertainity.in/`, `/ads.txt`, `/sitemap.xml`, and `/llms.txt`.
2. **Identify Exact Challenge Source:** Confirm whether triggers come from Free **Bot Fight Mode** (or Super Bot Fight Mode), Security Level (`High` / `Under Attack`), Browser Integrity Check, or a Custom WAF Rule.
   > [!IMPORTANT]
   > **Do NOT assume a Custom WAF `Skip` rule bypasses Cloudflare Free Bot Fight Mode** — Free Bot Fight Mode operates outside normal Custom Rule skip actions.
3. **Targeted Remediation Only:** Disable or relax only the confirmed offending challenge mechanism (never disable DDoS / SSL / TLS security wholesale).
4. **Disable Unwanted Managed `robots.txt` Override:** In Cloudflare Dashboard (Crawl Control / Bots -> `robots.txt` management), disable Managed `robots.txt` if confirmed overriding origin [robots.txt](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/public/robots.txt).
5. **Configure Canonical Apex-to-WWW Redirect:** Ensure `https://zertainity.in/*` -> `301` -> `https://www.zertainity.in/$1` works cleanly without interfering with `/.well-known/` or `/ads.txt`.
6. **External Network Verification:** From an external network (outside local browser cache), verify HTTP `200` (no `Cf-Mitigated: challenge`) for:
   - `https://www.zertainity.in/`
   - `https://www.zertainity.in/ads.txt`
   - `https://www.zertainity.in/robots.txt` (matches origin policy)
   - `https://www.zertainity.in/sitemap.xml`
   - `https://zertainity.in/` (`301` -> `https://www.zertainity.in/`)
