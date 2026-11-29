# Zertainity — Phase 17 Staging Preflight & Edge Function Readiness Manifest

**Target Staging Environment:** `zertainity-staging` | **Organization:** `wlcetelcbojoredfdyvy` | **Region:** `ap-south-1`  
**Production Environment (UNTOUCHED):** `lsnhzyknfuufscnpixve` (`ap-northeast-1`, `ACTIVE_HEALTHY`, Postgres `17.6.1.104`)  
**Authorization Status:** **`BLOCKED BY OWNER AUTHORIZATION`** — Documented for review; zero cloud resources created or mutated.

---

## 1. Edge Function Fleet Readiness Matrix (All `20` Local Functions)

Comparison against read-only live production `supabase functions list --project-ref lsnhzyknfuufscnpixve` (`19` active in production; `delete-own-account` local-only).

| Function | Local source | Prod version & `verify_jwt` | Local `config.toml` `verify_jwt` | Distributed rate limiter | Required secrets (beyond auto `SUPABASE_*`) | Authorization checks | Staging test required | Known compatibility risk |
|---|---|---|---|---|---|---|---|---|
| `update-user-profile` | Yes | v4 (`true`) | `true` | Yes (`closed`, 20/5m per actor) | `ALLOWED_ORIGINS` (optional) | JWT + `email_confirmed_at` + `admin`/`owner` in `user_roles`; actor bound to `user.id`; 4-field allow-list; `admin_update_profile_audited` | Yes (E2E modal + audit log + role bypass checks) | Requires `20261027051607` promoted (now present in `supabase/migrations/`) |
| `delete-own-account` | Yes | **Not deployed (local-only)** | `true` | Yes (`closed`, 5/10m + 10m single-use nonce) | `AUDIT_HASH_SECRET` (rec.), `RESEND_API_KEY` (best-effort) | JWT + `amr`/login freshness (`REAUTH_WINDOW_SECS`) + owner protection + explicit `"DELETE"` | Yes (reauth 403, replay nonce, FK deletion order) | **Requires `20261128200000`** FK cascades before staging/prod deploy; keep un-deployed in prod |
| `delete-user` | Yes | v14 (`true`) | `true` | Yes (`closed`) | Calls `send-notification` | JWT + `owner`-only in `user_roles` + no self/owner delete | Yes | Blocks on old prod DB until `20261128200000` is applied |
| `create-impersonation` | Yes | v7 (`true`) | `true` | Yes (`closed`, 10/5m per admin) | `ALLOWED_ORIGINS` (optional) | JWT + privileged role check in `user_roles` | Yes (15m UUIDv4 issuance) | None |
| `consume-impersonation` | Yes | v8 (**`true` drift**) | **`false`** (intentional) | Yes (`closed`, 20/5m per trusted IP) | `ALLOWED_ORIGINS` (optional) | One-time CSPRNG UUIDv4 token (`used=false AND expires_at > now()`); non-null `UUID_REGEX` check | **Yes (critical `verify_jwt = false` check)** | **Prod has `verify_jwt = true` drift**; deploy with `config.toml` (`false`) so unauthenticated token handoff / publishable keys work |
| `explain-analysis` | Yes | v9 (**`true` drift**) | **`false`** (intentional) | Yes (`emergency_fallback`, 15/1m per IP) | `OPENROUTER_KEY_1` | Validates `analysis` object + 429/503/502 error sanitization; returns `{ success: true, narrative }` | **Yes (pre-login public flow + narration parity)** | **Prod has `verify_jwt = true` drift**; `emergency_fallback` risks LLM spend during DB outage or distributed floods without OpenRouter cap |
| `support-chat` | Yes | v21 (`false`) | `false` | Yes (`emergency_fallback`, 10/1m per IP) | `OPENROUTER_KEY_1..6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY` | Validates array `<=20` msgs, `<=8000` chars; `max_tokens: 512`; static fallback branch | Yes (stream + static fallback on quota) | `emergency_fallback` per-isolate buckets risk spend during multi-isolate bursts unless provider caps active |
| `generate-pdf` | Yes | v7 (`true`) | `true` | Yes (`closed`, 15/5m per user) | `PDF_SERVICE_SECRET` (req.), `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL`, `RENDER_TIMEOUT` | JWT + HTML `<=2 MB` / CSS `<=200 KB` + HTML active-tag sanitization + `x-pdf-secret` | Yes (Node primary + Python fallback + SSRF block) | Fails closed (`503`) if `PDF_SERVICE_SECRET` is omitted; default `localhost` URLs fail in cloud unless overridden |
| `invite-user` | Yes | v25 (`true`) | `true` | Yes (`closed`) | Calls `send-notification` (`RESEND_API_KEY`) | JWT + `admin`/`owner`; blocks duplicate user | Yes (Phase 16 PII log redaction check) | None |
| `update-user-role` | Yes | v18 (`true`) | `true` | Yes (`closed`) | Calls `send-notification` | JWT + `owner`-only + no self-role change | Yes | Direct `user_roles` rewrite instead of `owner_replace_user_role` RPC (safe, future cleanup) |
| `send-notification` | Yes | v24 (`true`) | `true` | Yes (`closed`) | `RESEND_API_KEY` | JWT + `admin`/`owner` | Yes (Phase 16 PII log redaction check) | Use Resend sandbox/test addresses on staging |
| `test-email-sender` | Yes | v12 (`true`) | `true` | Yes (`closed`) | `RESEND_API_KEY` | JWT + `admin`/`owner` + recipient domain `@zertainity.in` restricted | Yes | Restricts recipients strictly to verified `@zertainity.in` |
| `resend-invite` | Yes | v12 (`true`) | `true` | Yes (`closed`) | Calls `send-notification` | JWT + `admin`/`owner` | Yes | Redirect URL currently hardcodes `https://zertainity.in/auth` — note for staging testing |
| `suspend-user` | Yes | v12 (`true`) | `true` | Yes (`closed`) | `ALLOWED_ORIGINS` (optional) | JWT + `admin`/`owner`; blocks self/owner; `owner` required to suspend `admin` | Yes | None |
| `unsuspend-user` | Yes | v12 (`true`) | `true` | Yes (`closed`) | `ALLOWED_ORIGINS` (optional) | JWT + `admin`/`owner` | Yes | None |
| `export-users` | Yes | v13 (`true`) | `true` | Yes (`closed`) | `ALLOWED_ORIGINS` (optional) | JWT + `admin`/`owner`; invokes `get_all_users_with_roles()` | Yes | Uses `service_role` inside Edge Function cleanly |
| `list-users` | Yes | v13 (`true`) | `true` | Yes (`closed`) | `ALLOWED_ORIGINS` (optional) | JWT + `admin`/`owner` | Yes | None |
| `setup-admin` | Yes | v17 (`true`) | `true` | No (one-time bootstrap + DB policy dropped) | `INITIAL_ADMIN_EMAIL` (req.) | JWT + exact `INITIAL_ADMIN_EMAIL` match + zero existing `admin` rows | Yes (first bootstrap only) | Bootstrap fails `500` if `INITIAL_ADMIN_EMAIL` unset |
| `check-admin-exists` | Yes | v12 (`false`) | `false` | No (read-only boolean; non-cost-bearing) | `ALLOWED_ORIGINS` (optional) | Returns only `{ adminExists: boolean }` | Yes | Safe; zero PII returned |
| `analyze` | Yes | v2 (`false`) | `false` | No (`410` static stub) | None | Returns static deprecation JSON (`410`) | Optional (`410` check) | Intentionally retired |

### Deep-Dive Verification Spotlights
1. **`consume-impersonation`:** Uses single-use 122-bit CSPRNG UUIDv4 token (`crypto.randomUUID()`) with 15m TTL from `create-impersonation`, atomic `UPDATE ... WHERE token = rawToken AND used = false AND expires_at > now()`, strict `UUID_REGEX` checks on nullable `target_user_id`/`admin_id`, uniform `400` error, and fail-closed `20/300s` IP rate limiting. Documented `verify_jwt = false` in [config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml#L48-L49); **must** deploy using `config.toml` so prod's `verify_jwt: true` drift is not repeated on staging.
2. **`explain-analysis`:** Contract parity `{ success: true, narrative }` verified across [explain-analysis/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/explain-analysis/index.ts) and [api.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/analysis_engine/api.ts). Deterministic calculations stay 100% functional on narration failures/offline. `verify_jwt = false` supports anonymous/pre-login exploration; emergency in-memory rate-limit fallback carries uncoordinated LLM spend risk unless OpenRouter budgets/caps are enforced (owner decision logged in [PHASE17_OWNER_DECISIONS.md](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/PHASE17_OWNER_DECISIONS.md)).
3. **`update-user-profile`:** Matches recovered RPC `admin_update_profile_audited` (`20261027051607`). Binds `p_actor_user_id` exclusively from verified JWT `user.id` (`email_confirmed_at` checked), allow-lists only `display_name`, `phone_number`, `location`, `bio`, ignores spoofed `role`/`email`/`p_actor_user_id`, and logs `changed_fields` atomically to `audit_log`.
4. **`delete-own-account`:** Confirmed **local-only** (not present in production `supabase functions list`). Enforces `amr`/login freshness (`REAUTH_WINDOW_SECS`), `5/600s` + single-use confirmation nonce, blocks `owner` self-deletion, invalidates impersonation tokens beforehand, deletes `auth.users` before secondary table cleanup, writes HMAC-SHA256 `deletionRef` tombstone, and gracefully handles partial cleanup failures. Remains undeployed until after `20261128200000` is verified.

---

## 2. Complete Staging Deployment Manifest (`zertainity-staging`)

### 2.1 Supabase Platform (`zertainity-staging`)
- **Project Name:** `zertainity-staging` | **Organization:** `wlcetelcbojoredfdyvy` | **Region:** `ap-south-1`
- **Database Migration Order (`44` files):** `20251020091955` -> ... -> `20260821000000` -> `20261025202700` *(new prereq)* -> `20261025202854`..`20261027051607` -> `20261128000000` -> `20261128100000` -> `20261128200000`.
- **Platform-Provided Dependencies:** `auth` schema (`auth.users`), roles `anon`/`authenticated`/`service_role`, `supabase_realtime` publication, `public.rls_auto_enable()`, `pg_trgm`.
- **Storage Buckets:** `import-files` (missing from SQL; create manually in staging only if CSV import testing runs, preferably private with size limits).
- **Auth Redirect & OAuth Config:**
  - Site URL: staging Vercel Preview URL (e.g., `https://<staging-preview-url>`).
  - Redirect URLs: staging preview `/auth` & `/reset-password` (+ `http://localhost:5173/**` if testing locally).
  - Google OAuth: create separate staging OAuth client ID/secret or disable OAuth and test email/password + synthetic accounts (`staging-owner@example.test`, etc.).
- **Edge Function Deployment Order:** Deploy `supabase functions deploy --project-ref <STAGING_REF>` using repo `supabase/config.toml` after `supabase db push` succeeds (`delete-own-account` deployed to staging only after validating `20261128200000`). Note `send-notification` -> `invite-user`/`resend-invite`/`delete-user`/`update-user-role` ordering doesn't break deploy, but secrets (`PDF_SERVICE_SECRET`, `OPENROUTER_KEY_1`, `INITIAL_ADMIN_EMAIL`, `AUDIT_HASH_SECRET`, `RESEND_API_KEY`, `ALLOWED_ORIGINS`) should be set **before** live smoke tests.

### 2.2 Vercel (Staging Preview)
- **Public Browser Build Vars (`VITE_*`):**
  - `VITE_SUPABASE_URL` -> staging project URL
  - `VITE_SUPABASE_PUBLISHABLE_KEY` -> staging anon/publishable key
  - `VITE_SENTRY_DSN` -> staging Sentry project DSN (or leave empty to disable)
  - `VITE_SENTRY_RELEASE` -> staging release tag
  - **`VITE_ADSENSE_CLIENT_ID` -> EXPLICITLY OMIT** on staging/preview so Google AdSense scripts never load on non-production origins.
- **Server-Side Variables:** None currently required by static Vite frontend; keep all `SUPABASE_SERVICE_ROLE_KEY`, `PDF_SERVICE_SECRET`, `AUDIT_HASH_SECRET`, `RESEND_API_KEY`, and LLM keys strictly outside Vercel `VITE_*`.

### 2.3 PDF Microservices (`zertainity-pdf-service/` Node & `backend/` Python)
- **Node Puppeteer Service (`zertainity-pdf-service/index.js`):**
  - `PDF_SERVICE_SECRET` (required, fail-closed `503`, distinct staging value)
  - `CORS_ORIGINS` (staging Vercel preview origin + staging Supabase origin if direct, comma-separated; `*` rejected)
  - `MAX_CONCURRENT_RENDERS` (default `3`), `MAX_PDF_OUTPUT_BYTES` (default `15728640` / 15 MiB), `RENDER_TIMEOUT` (default `25000` ms)
  - `PUPPETEER_EXECUTABLE_PATH` (explicit Chromium binary path if not bundled)
  - Health endpoint: `GET /` -> `{"ok":true,"service":"zertainity-pdf-service",...}`
- **Python FastAPI/WeasyPrint Service (`backend/main.py`):**
  - `PDF_SERVICE_SECRET` (required, fail-closed `503`, matching Node staging secret)
  - `CORS_ORIGINS` (matching staging CSV allow-list; `*` ignored)
  - `PDF_LINEARIZE` (`"1"`/`"true"`/`"yes"` optional)
  - Health endpoint: `GET /` -> `{"ok": true, "service": "Zertainity PDF Service"}`
  - Input limits enforced in code: `MAX_HTML_BYTES = 2 MB`, `MAX_CSS_BYTES = 200 KB`, rate limit `20` req/`60s`.

### 2.4 Strict Environment Variable Classification (Names Only)
- **Frontend-safe (`VITE_*`, public browser bundle):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_ADSENSE_CLIENT_ID` (prod only), `VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE`.
- **Supabase Edge Function secrets (`supabase secrets set`):** `AUDIT_HASH_SECRET`, `RESEND_API_KEY`, `INITIAL_ADMIN_EMAIL`, `ALLOWED_ORIGINS`, `OPENROUTER_KEY_1`..`6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY`, `PDF_SERVICE_SECRET`, `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL`, `RENDER_TIMEOUT` *(plus Supabase-injected `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`)*.
- **PDF service host secrets:** `PDF_SERVICE_SECRET`, `CORS_ORIGINS`, `MAX_CONCURRENT_RENDERS`, `MAX_PDF_OUTPUT_BYTES`, `RENDER_TIMEOUT`, `PUPPETEER_EXECUTABLE_PATH`, `PDF_LINEARIZE`.
- **Vercel server-only secrets:** None required for static SPA (`VITE_*` only).
- **Local dev-only:** `.env` (gitignored), local test `PORT`, `PUPPETEER_EXECUTABLE_PATH` pointing to local cache.
