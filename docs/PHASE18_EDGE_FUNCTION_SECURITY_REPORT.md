# Zertainity — Phase 18 Edge Function Security, Rate-Limiting & Cost-Control Report

**Environment Checked Read-Only:** `lsnhzyknfuufscnpixve` (Edge Function inventory via `supabase functions list --project-ref lsnhzyknfuufscnpixve`) + local source review of all 20 Edge Functions and `_shared/` modules.  
**Remote Mutation Status:** **NONE** — Zero Edge Functions deployed or secrets modified.

---

## 1. Special Attention Function Audits (Local Code + Offline Security Tests: `VERIFIED PASS`)

### 1.1 `consume-impersonation`
- **Gateway JWT Config:** `verify_jwt = false` in [supabase/config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml#L48-L49) (note: production v8 currently has `verify_jwt: true` drift).
- **Alternative Authentication & Controls ([consume-impersonation/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/consume-impersonation/index.ts)):**
  - Tokens are issued exclusively by authenticated/admin-verified `create-impersonation` (`verify_jwt = true`, `10/300s` fail-closed rate limit, `crypto.randomUUID()` 122-bit CSPRNG entropy, `15`-minute TTL).
  - Consumption enforces fail-closed distributed rate limiting (`20` req / `300s` per trusted IP -> `503` if DB limiter fails).
  - Performs atomic one-time `UPDATE public.impersonations SET used = true WHERE token = rawToken AND used = false AND expires_at > now()`, blocking concurrent reuse/replay.
  - Validates nullable `target_user_id` and `admin_id` against `UUID_REGEX`, returns uniform HTTP `400` (`"Token invalid, already used, or expired"`), and writes `impersonation_started` to `audit_log`.
- **Staging Action:** **`NOT TESTED` live on staging** (`BLOCKED BY OWNER AUTHORIZATION`); must deploy with `config.toml` (`verify_jwt = false`).

### 1.2 `explain-analysis`
- **Gateway JWT Config:** `verify_jwt = false` in [config.toml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/config.toml#L39-L40) to allow pre-login public analysis narration and `sb_publishable_*` anon keys (production v9 currently has `verify_jwt: true` drift).
- **Controls & Contract ([explain-analysis/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/explain-analysis/index.ts) & [api.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/analysis_engine/api.ts)):**
  - Enforces `checkRateLimit(..., "explain-analysis", 15, 60)`, rejects invalid JSON (`400`), missing/non-object `analysis` (`422`), missing `OPENROUTER_KEY_1` (`503`), and upstream/empty/whitespace completions (`502`) without echoing provider traces or keys.
  - Response contract `{ success: true, narrative }` verified offline end-to-end with `performCareerAnalysis` (`explainAnalysisContract.test.ts` `5/5` pass), preserving deterministic assessment output on failure.
  - **Known Trade-off:** `emergency_fallback` limiter allows up to `15` req/`60s` *per Edge isolate* during a DB outage without cross-isolate coordination -> requires provider spend caps (Section 3).

### 1.3 `update-user-profile`
- **Controls ([update-user-profile/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/update-user-profile/index.ts)):**
  - `verify_jwt = true`, verifies `user.email_confirmed_at` and `admin`/`owner` role in `user_roles`, fail-closed `20/300s` rate limit per `user.id`, `4096`-byte body cap, strict `UUID_REGEX` on `targetUserId`.
  - Allow-lists only `display_name` (<=200), `phone_number` (<=200), `location` (<=200), `bio` (<=2000), silently drops spoofed `role`/`email`/`p_actor_user_id`, binds `p_actor_user_id` exclusively to verified JWT `user.id`, and calls `public.admin_update_profile_audited` (`20261027051607`).

### 1.4 `delete-own-account`
- **Production Presence:** **`READ-ONLY PRODUCTION VERIFIED` — ABSENT from production `supabase functions list` (local-only; keep undeployed on prod).**
- **Controls ([delete-own-account/index.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/delete-own-account/index.ts)):**
  - `verify_jwt = true`, fail-closed `5/600s` user rate limit, `REAUTH_WINDOW_SECS` check preferring `amr[].timestamp`, explicit `"DELETE"` confirmation + optional 10-minute single-use `confirmationNonce`, owner self-delete block (`403`), pre-deletion invalidation of unused impersonation tokens, `auth.admin.deleteUser()` executed **before** secondary table cleanup, partial-failure `500` reporting, HMAC-SHA256 `deletionRef` tombstone (`AUDIT_HASH_SECRET`), and best-effort Resend email.
  - Requires `20261128200000` FK cascades before staging/production deployment.

---

## 2. All Other Functions with `verify_jwt = false` (`supabase/config.toml`)
- `support-chat`: Public AI widget; constrained by array limit (`<=20` messages), length limit (`<=8000` chars), `max_tokens: 512`, and `10/60s` rate limit (see Section 3 risk note).
- `check-admin-exists`: Read-only bootstrap probe returning only `{ adminExists: boolean }` (zero PII).
- `analyze`: Permanently deprecated `410` static JSON stub.

---

## 3. Distributed Rate-Limiting & LLM Cost-Control Review (`STATICALLY REVIEWED`)

1. **Multi-Isolate DB Limiter (`20261128100000`):** Uses transaction-scoped `pg_advisory_xact_lock(hashtext(_resource || ':' || _key))` inside PostgreSQL, serializing concurrent bursts safely across Deno isolates without flooding `rate_limit_log` on denied calls.
2. **Header Spoofing & Trusted Proxy Assumption (`getTrustedClientIp` in [rate-limit.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/functions/_shared/rate-limit.ts#L83-L99)):**
   - Checks `cf-connecting-ip`, then `x-real-ip`, then rightmost `x-forwarded-for`.
   - **Trust Boundary Finding:** Hosted Supabase Edge Functions run behind Cloudflare ingress which sets/overwrites `cf-connecting-ip`. **However**, if an isolate is ever exposed directly (local `supabase functions serve` or alternate proxy that does not sanitize `cf-connecting-ip`), external callers can spoof `cf-connecting-ip` to bypass IP rate limits. Local unit tests mock request headers and **do not** prove proxy header stripping on the live gateway.
3. **Fail-Closed vs Emergency Fallback:** Sensitive functions (14 resources) fail closed (`503`) on DB outage. Public `support-chat` and `explain-analysis` use per-isolate in-memory `emergencyBuckets` (`emergency_fallback`), which **does not** enforce global spend limits across multiple Deno isolates or distributed IP rotation.
4. **Cleanup Scheduling:** `public.cleanup_rate_limit_log(3600)` must be scheduled hourly (`pg_cron` or scheduled Edge task) in staging/prod to prevent table growth.
5. **Mandatory Production/Staging LLM Safeguard:** Configure **hard monthly/daily provider spend caps** directly on `OPENROUTER_KEY_1..6`, `NVIDIA_API_KEY`, and `GEMINI_API_KEY` before enabling staging or public traffic.
