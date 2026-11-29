# Zertainity — Final Owner Action Checklist (External & Staging/Production Gates)

All local code, security, SEO, and CI PostgreSQL 17.6 checks are complete on branch `chore/deps/eslint-10-migration`. Complete the following owner-controlled actions in order before merging to `main` and going live.

---

## 1. Provision & Verify Isolated Staging First (Recommended)

Follow [STAGING_SETUP_RUNBOOK.md](./STAGING_SETUP_RUNBOOK.md):

1. Create `zertainity-staging` in organization `wlcetelcbojoredfdyvy` (region `ap-south-1`).
2. Link and push all 46 local migrations to staging (NEVER run this against production ref `lsnhzyknfuufscnpixve` during staging validation):
   ```bash
   supabase link --project-ref <STAGING_REF>
   supabase db push
   ```
3. Set staging Edge Function secrets (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, fresh `PDF_SERVICE_SECRET`, fresh `AUDIT_HASH_SECRET`, `RESEND_API_KEY`, `INITIAL_ADMIN_EMAIL`, `OPENROUTER_KEY_1`, `ALLOWED_ORIGINS`) and deploy all 20 Edge Functions (including `delete-own-account` and updated `consume-impersonation` with `verify_jwt = true`).
4. Smoke-test signup, quiz completion, `explain-analysis`, `create-impersonation`/`consume-impersonation`, `delete-own-account`, and real Linux/Render WeasyPrint + Node Puppeteer PDF generation.

---

## 2. Production Supabase Rollout (`lsnhzyknfuufscnpixve`)

After staging passes and PR merge is approved:

1. Take a pre-migration database backup/snapshot in the Supabase Dashboard (`lsnhzyknfuufscnpixve`).
2. Inspect production `careers` and `user_saved_careers` row/orphan prechecks as documented in `docs/PHASE22_BOOKMARK_DATA_PRESERVATION.md` before applying `20261129000000_reconcile_careers_and_saved_careers_schema.sql` and `20261129100000_complete_security_and_rls_remediation.sql`.
3. Repair migration history for any already-applied October 2026 migrations if needed, then apply pending migrations (`20261025202700`, `20261128*`, `20261129*`).
4. Generate and set the missing production secret:
   ```bash
   openssl rand -hex 32
   supabase secrets set --project-ref lsnhzyknfuufscnpixve PDF_SERVICE_SECRET=<GENERATED_HEX>
   ```
   Match that exact `PDF_SERVICE_SECRET` on the hosted PDF services (`zertainity-pdf-service` & `backend/`).
5. Deploy all 20 Edge Functions to `lsnhzyknfuufscnpixve` (explicitly deploying the missing `delete-own-account` function and syncing `consume-impersonation`). Confirm whether `explain-analysis` should keep `verify_jwt = false` (matches public quiz UX) or `verify_jwt = true` (currently live in prod).

---

## 3. Standalone PDF Microservices Deployment

- **Node PDF Service (`zertainity-pdf-service/index.js`):** Note that `zertainity-pdf-service/` is ignored by `.gitignore` in the main repository. Commit/push or redeploy the hardened `index.js` directly to its host with `PDF_SERVICE_SECRET` and `CORS_ORIGINS=https://www.zertainity.in,https://zertainity.in` configured.
- **Python WeasyPrint Service (`backend/main.py`):** Redeploy to Render/Linux container (`weasyprint` and `pikepdf` included) with `PDF_SERVICE_SECRET` and verify binary `%PDF-` output in Linux container.

---

## 4. Vercel & Cloudflare Deployment Checks

1. Merge PR from `chore/deps/eslint-10-migration` to `main` (or trigger production Vercel deploy).
2. Confirm Vercel production environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_ADSENSE_CLIENT_ID`, and optional `VITE_SENTRY_DSN` / `VITE_SENTRY_RELEASE` (no server secrets in `VITE_*`).
3. Verify after deploy:
   - `curl -I https://zertainity.in/` returns `308`/`301` redirect to `https://www.zertainity.in/`.
   - `https://www.zertainity.in/sitemap.xml` serves the updated `119`-URL sitemap (without `/quiz` or `/education-level`).
   - `https://www.zertainity.in/llms.txt` serves `text/plain` instead of SPA HTML.
4. **Cloudflare Dashboard:** Review Cloudflare **Managed `robots.txt` / AI Crawl Control (`Content-Signal`)** setting if you want `/robots.txt` served verbatim without Cloudflare prepending directives.

---

## 5. Google AdSense & CMP Compliance Before Resubmission

- Confirm `ads.txt` (`pub-4407603057931203`), AdSense meta tag, Privacy Policy, Terms of Service, About, Contact, and Methodology pages are live on `https://www.zertainity.in/`.
- If serving traffic from **EEA, UK, or Switzerland**, connect a Google-certified CMP (e.g., Google Funding Choices in the AdSense Console; CSP headers already allow `fundingchoicesmessages.google.com`) before enabling personalized ads for those regions.
- Verify no unverified claims remain live, then submit/request review in the Google AdSense dashboard.

---

## 6. Dependency Hygiene Follow-Up

- Review `npm audit --omit=dev` advisory on `zod <4.6.6` (SemVer upgrade to `4.6.7`) in a dedicated dependency PR with full form validation testing.
