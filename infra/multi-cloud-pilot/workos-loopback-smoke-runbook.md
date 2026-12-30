# Phase 33 — Operator-local keyless WorkOS staged sign-in

The previous Cloudflare smoke Worker failed before receiving a token endpoint response. GitHub Actions successfully reached the exact WorkOS staging endpoints, but those results do not test a genuine authorization code. This alternative binds a local-only HTTP server to **127.0.0.1:53682** instead of exposing a Worker, tunnel, public port or using a WorkOS API key. WorkOS staging officially allows HTTP loopback redirect URIs; a dashboard API **dry-run** validated the exact callback and a separate read confirmed the one original redirect remained intact. This was not a persisted change.

## Before running

- Use a trusted personal computer running Node 22+ and a browser **on the same device**. Do not use remote shell port forwarding, a tunnel, public IP, real account, or CI. Existing staging WorkOS client is `client_01MASPQZ98FNZNXQ5S989QH13M`, application `app_01MASPQZDGV1FCQKH73VBD3NXN`. Independently verify it is Zertainity's sandbox, not production.
- Create exactly one new disposable staging AuthKit password identity using an approved mailbox alias of the form `johanmanoj2009+zertainity-workos-p33-<12-to-32-lowercase-hex>@gmail.com` or `zertainity+zertainity-workos-p33-<12-to-32-lowercase-hex>@gmail.com`. Use a new random strong password; only that fixture may be used. Confirm its exact UID in the WorkOS dashboard. WorkOS may send a staging verification message to that authorized mailbox during sign-in. Do not use an existing real user or sign in using a social account.
- Preserve the original redirect list and default. Temporarily add the single non-default exact URI `http://127.0.0.1:53682/callback` to the staging application; no wildcard, no CORS change, no production changes. Remove only this URI after the run and compare the original list. Do not leave temporary credentials or user sessions active.
- Fetch the current isolated Supabase staging **publishable** key from the existing staging configuration; do not use a service role or production key. Keep all values out of the repository, shared logs, and chat.

## Run from repository root, on the local device

```sh
cd infra/multi-cloud-pilot/workos-jwt
npm ci --ignore-scripts --no-audit
cd ../../..
export WORKOS_LOOPBACK_CONFIRM=client_01MASPQZ98FNZNXQ5S989QH13M
# Set the next three shell environment variables privately to the exact values.
# WORKOS_SMOKE_USER_ID, WORKOS_SMOKE_EMAIL, SUPABASE_STAGING_PUBLISHABLE_KEY
node infra/multi-cloud-pilot/gateway/workos-loopback-smoke.mjs
```

Open the private launch URL printed in the interactive local terminal in a fresh browser profile. Sign in only as the disposable password fixture. The random launch path is single-use, separate from random state and S256 PKCE verifier; the server accepts only the exact loopback host, GET and fixed callback path, consumes matching state at most once and redirects immediately to a static /done to remove the code from the browser URL. It times out after five minutes. The program checks the exact expected verified synthetic user, verifies the signed WorkOS token against the pinned staging issuer/client/JWKS using the existing JOSE verifier, checks authentication time is consistent with the current attempt, checks hosted Supabase accepted the genuine token only as unlinked (no canonical identity) and denies malformed and anonymous requests. It prints Boolean flags and a bounded failure-stage label only; no authorization code, JWT, refresh token, email or password is logged. No canonical link or app session is issued. A lost response can still mean provider-side session creation. A pass does not prove live canonical linked-account isolation.

## Mandatory cleanup even if failed or cancelled

Use WorkOS dashboard or trusted staging management connector to revoke all sessions belonging to the exact synthetic UID, then delete only that UID after checking the exact generated alias. Independently verify the fixture is absent and temporary callback removed, restoring the original list. If a real account was used by mistake, do not revoke or delete it using this procedure; close the browser and notify the account owner. The harness deliberately cannot perform management operations or invent an API credential. Clear locally set environment values and discard the temporary browser profile. Do not enable the closed gateway or production login on the basis of this smoke.

Local regression: `node --test infra/multi-cloud-pilot/gateway/workos-loopback-smoke-check.mjs`. Includes actual local HTTP transport with mock upstream; it authenticates no real users. The shared CI runs this synthetic test only.

Official documentation:
- https://workos.com/docs/reference/authkit/authentication/get-authorization-url/redirect-uri
- https://workos.com/docs/authkit/environments
- https://workos.com/docs/reference/authkit/authentication/code
