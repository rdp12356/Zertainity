# Zertainity — Phase 15 Edge Function Inventory & Parity Report

**Scope**: All 19 Edge Functions in `supabase/functions/` (plus shared helpers in `_shared/`) vs. live `supabase functions list --output json` on `lsnhzyknfuufscnpixve`.  
Zero Edge Functions were deployed or deleted in Phase 15.

---

## 1. Complete Inventory & Drift Matrix

| Function | Local Exists? | Remote Deployed? | Remote `verify_jwt` | Local `config.toml` `verify_jwt` | Auth & Role Model | Rate Limit & Failure Policy | Key DB / RPC Dependencies | Secrets Required (excl. `SUPABASE_*`) | Drift & Parity Notes |
|---|---|---|---|---|---|---|---|---|---|
| `analyze` | Yes | v2 ACTIVE | `false` | `false` | Static `410 Gone` stub | None (`410`) | None | None | In sync |
| `check-admin-exists` | Yes | v12 ACTIVE | `false` | `false` | Public read (`service_role` query) | None | `user_roles` | None | Consider public IP rate limit in future |
| `consume-impersonation` | Yes | v8 ACTIVE | **`true`** | **`false`** | One-time `impersonations` token; rejects `null` `target_user_id`/`admin_id` | `20/300s` IP, **closed (`503`)** | `check_rate_limit`, `impersonations`, `user_profiles`, `audit_log` | None | **`verify_jwt` drift** (see `PHASE15_DECISIONS.md`) + Phase 13 hardening undeployed |
| `create-impersonation` | Yes | v7 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `10/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `impersonations` | None | Phase 13 UUID check undeployed |
| `delete-own-account` | **Yes** | **NOT DEPLOYED** | N/A | `true` | JWT + `amr` <=300s reauth + nonce + non-owner | `5/600s` & `1/600s` `user.id`, **closed (`503`)** | `check_rate_limit`, `shared_results`, `analysis_results`, `impersonations`, `career_history`, `user_profiles`, `audit_log` | `AUDIT_HASH_SECRET`, `RESEND_API_KEY` | **Local-only** + Phase 13 fail-closed invalidation |
| `delete-user` | Yes | v14 ACTIVE | `true` | `true` | JWT + `owner` only + non-self/non-owner target | `10/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `impersonations`, `audit_log` | Invokes `send-notification` | Phase 13/14 hardening undeployed |
| `explain-analysis` | Yes | v9 ACTIVE | **`true`** | **`false`** | Kong JWT only (`auth.getUser` not parsed inside function) | `15/60s` IP, **emergency_fallback** | `check_rate_limit` (remote uses `consume_ai_quota`!) | `OPENROUTER_KEY_1` | **`verify_jwt` drift** + response key `{ narrative }` vs `api.ts` `explanation` |
| `export-users` | Yes | v13 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `5/600s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `user_profiles`, `suspended_users` | None | Undeployed rate limit wiring |
| `generate-pdf` | Yes | v7 ACTIVE | `true` | `true` | JWT + `auth.getUser` | `15/300s` `user.id`, **closed (`503`)** | `check_rate_limit` | `PDF_SERVICE_SECRET`, `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL`, `RENDER_TIMEOUT` | `PDF_SERVICE_SECRET` missing on prod |
| `invite-user` | Yes | v25 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `20/600s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `user_profiles`, `audit_log` | Invokes `send-notification` | Phase 14 safe error messages & trusted IP undeployed |
| `list-users` | Yes | v13 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `30/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `user_profiles`, `suspended_users` | None | Undeployed rate limit wiring |
| `resend-invite` | Yes | v12 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `10/600s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles` | None | Undeployed rate limit wiring |
| `send-notification` | Yes | v24 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `30/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles` | `RESEND_API_KEY` | Undeployed rate limit wiring |
| `setup-admin` | Yes | v17 ACTIVE | `true` | `true` | JWT + `INITIAL_ADMIN_EMAIL` + 0 admins | None | `user_roles` | `INITIAL_ADMIN_EMAIL` | In sync |
| `support-chat` | Yes | v21 ACTIVE | `false` | `false` | Public (`verify_jwt = false`) | `10/60s` IP, **emergency_fallback** | `check_rate_limit` (remote uses `consume_ai_quota`!) | `OPENROUTER_KEY_1..6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY` | Rate limit backend parity diff |
| `suspend-user` | Yes | v12 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `20/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `suspended_users`, `audit_log` | None | Undeployed rate limit wiring |
| `test-email-sender` | Yes | v12 ACTIVE | `true` | `true` | JWT + `admin`/`owner` + `@zertainity.in` cap | `3/600s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles` | `RESEND_API_KEY` | Undeployed rate limit wiring |
| `unsuspend-user` | Yes | v12 ACTIVE | `true` | `true` | JWT + `admin`/`owner` | `20/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `suspended_users` | None | Undeployed rate limit wiring |
| `update-user-profile` | **Restored (Phase 15)** | **v4 ACTIVE** | `true` | `true` (added) | JWT + `email_confirmed_at` + `admin`/`owner` | `20/300s` `user.id`, **closed (`503`)** (added) | `check_rate_limit`, `user_roles`, `admin_update_profile_audited` | None | Restored locally + added rate limit; requires `20261027051607` RPC on target DB |
| `update-user-role` | Yes | v18 ACTIVE | `true` | `true` | JWT + `owner` only + non-self target | `20/300s` `user.id`, **closed (`503`)** | `check_rate_limit`, `user_roles`, `audit_log` | Invokes `send-notification` | Phase 15 stripped raw `error.message` HTTP leaks; prod retains v18 until deployed |
