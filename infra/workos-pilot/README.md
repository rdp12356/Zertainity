# WorkOS AuthKit — isolated staging pilot

This is a serverless proof of the authorization-code flow, not a second production login. It has no Supabase bindings, no application sessions, no privileges, no database writes, and no deployment automation. A successful exchange only confirms that a verified WorkOS user can authenticate. Production remains on Supabase Auth.

## Active staging pilot

The dedicated Zertainity WorkOS staging project and Cloudflare Worker were provisioned on 2026-12-26. The pilot origin is https://zertainity-workos-pilot.johanmanoj2009.workers.dev and WorkOS permits only its exact callback. The deployed Worker uses explicit public-PKCE mode with the staging client ID, no API key, no production bindings, and disabled preview URLs. Checked-in configuration remains inert; deployment values are set separately. This public test endpoint must not receive real student data and does not create an application session. Google OAuth and session creation were verified in WorkOS staging on 2026-12-26; other provider round trips are still pending.

## Setup (staging only)

1. Create a separate WorkOS **staging** environment and enable the desired authentication methods in its dashboard. Configure Google, GitHub and Microsoft with staging OAuth credentials as needed. Do not import real student data or connect production OAuth clients.
2. Choose a dedicated Cloudflare Workers staging hostname. In WorkOS add its exact HTTPS origin plus `/callback` as an allowed redirect. Set `PILOT_ORIGIN` to that exact origin (no trailing slash) and `WORKOS_CLIENT_ID` to the staging client ID in a local copy of Wrangler config. The checked-in empty configuration fails closed. Do not use production, www or admin hosts.
3. Set `PILOT_AUTH_MODE=public-pkce` explicitly for this pilot. WorkOS supports a public-client authorization-code exchange with PKCE and no API key; see https://workos.com/docs/sdks/node. The browser-bound verifier and state are required for every exchange. Deploy only the staging worker using a reviewed Wrangler version, restrict testers, and configure rate limits before broader sharing. Never record callback query strings, exchange responses, tokens or student data.
4. Open the staging worker's `/login` route. The callback reports success only after WorkOS accepts the one-time authorization code and returns a verified user. Tokens and personal details are discarded. Test cancellation, expired state, provider denial, and each configured sign-in method. This intentionally does **not** keep a WorkOS application session or log anyone into Zertainity.

For local regression checks (Node 22.18+ or Node 24):

```sh
node --experimental-strip-types --test infra/workos-pilot/pilot-check.mjs
npx tsc --noEmit --strict --skipLibCheck --target es2022 --module esnext --moduleResolution bundler --lib es2022,dom infra/workos-pilot/worker.ts
```

The test uses synthetic requests and a mocked WorkOS exchange. Before deployment, validate Wrangler configuration and run an actual staging OAuth round trip. Production logs/traces must use redacted structured events and never expose callback URLs or authorization headers.

## Isolated identity database

The separate Supabase WorkOS staging project was provisioned and the reviewed `staging-identity.sql` applied there only. These scripts intentionally live outside `supabase/migrations` so they cannot be picked up by a production migration workflow. The private schema contains an explicit approval table and uniquely scoped identity links preserving the legacy UUID. Both enforce RLS; browser-facing roles and service_role have no schema or table grants. The bridge has no login or application membership, and can select and insert only; PostgreSQL's creator membership for postgres has ADMIN, but not INHERIT or SET. No real users, passwords, tokens or data were copied.

`staging-identity-check.sql` performs synthetic regression checks for safe grants, valid canonical mapping, duplicate subject/reassignment, duplicate legacy UUID, unapproved accounts, cross-environment scope, prohibited update/delete/approval, and cascade revocation. Its inner transaction is intentionally rolled back. The live staging tests passed, and post-test counts confirmed zero users, approvals, links and two RLS-enabled tables. Security advisors returned no findings. These are database-boundary tests, not proof of a complete end-to-end linking flow. The bridge role is deliberately inert until a reviewed gateway proves both identities and a restricted database connection is provisioned.

## Migration gates

- Keep existing Supabase Auth active for students/admins. App.tsx, Auth, Settings, Admin, SavedRoadmap and saved-careers hooks use Supabase sessions. Database RLS and many relationships depend on Supabase user UUIDs.
- Use a server-side identity mapping with uniqueness on (issuer, subject) and the canonical existing UUID. A verified email alone must never auto-link to an existing account or grant any role. Link only after proof of both identities under a controlled migration flow; keep privileged accounts on legacy auth until independently reviewed.
- Implement WorkOS session verification using the official SDK and environment-bound issuer/client ID, refresh/revocation and logout before exposing authenticated API operations. Enforce roles on the server, not browser claims. Do not expose a service-role key or general database proxy; use narrowly scoped database access and explicit ownership checks, with negative tests against cross-account access.
- Use a standalone PostgreSQL connection path with scoped authorization only after confirming provider billing and isolation. Direct WorkOS-to-Supabase API integration can still incur third-party MAU charges; WorkOS AuthKit's own free allowance does not remove database/egress/Worker limits.
- Run staging tests for legacy sign-in, OAuth providers, ID linking conflicts, token expiry/revocation, account deletion/export, RLS isolation, administrator role boundaries, data migration and rollback. Load-test representative concurrency and estimate costs before cutover. No public production switch until all gates pass.

Official references:
- https://workos.com/docs/reference/authkit/authentication/get-authorization-url
- https://workos.com/docs/reference/authkit/authentication
- https://workos.com/docs/reference/authkit/session-tokens/access-token
- https://supabase.com/kb/faqs/auth/workos-third-party-auth
- https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users-third-party

## Dual-proof gateway core (not a deployed application endpoint)

`link-gateway.ts` pins the dedicated WorkOS and Supabase staging environments and validates a legacy bearer token with the staging Auth server, then exchanges a one-time WorkOS authorization code with its PKCE verifier. It accepts only confirmed non-anonymous legacy users and verified, non-impersonated WorkOS users. The writer receives only the two verified identities and staging client ID; addresses are never compared and no application role is granted. All failures are fail-closed. The caller must still implement a browser-bound state check, fresh legacy sign-in, CSRF protection, and a one-time browser flow; the module by itself is not an HTTP endpoint or a complete session system.

`staging-link-operation.sql` provides an invoker-only, parameterized database operation with idempotency and conflict denial. The database approval remains mandatory. It does not grant new login permissions. `staging-link-operation-check.sql` tests the operation as the bridge role with synthetic accounts and rolls back its own data and role changes. The eventual writer must use `SELECT zertainity_identity.link_approved_account($1,$2,$3)` via a dedicated least-privileged serverless connection. Do not expose it as a public RPC or use a service-role key. Until that connection and the browser flow are implemented and independently tested, the live Worker remains a login smoke test only.

## Private Hyperdrive staging gateway

On 2026-12-27 IST a dedicated Cloudflare Hyperdrive configuration was created for the empty staging Supabase database. It uses the direct database hostname, an isolated PostgreSQL role, encrypted SSL-required transport, disabled query caching and a five-connection origin cap. No production configuration or paid plan change was made. The credential was generated in the staging database, handed directly to the Hyperdrive API and not recorded in this repository; the one-time bootstrap function was removed. The role credential expires 2027-01-25 UTC and must be rotated before a longer staging trial. Certificate identity verification (verify-full) is still a production gate.

`staging-gateway-role.sql` installs a second, non-inheriting runtime role with schema USAGE and EXECUTE on one fixed-client function only. The function runs as the existing non-login restricted bridge, not postgres, with an empty search path. No direct mapping, student, auth or storage table access is granted. `staging-gateway-role-check.sql` checks isolated privileges and synthetic denial before the runtime role is given a password. Credential provisioning is an operator task, not a repository migration; the role is inert until that separate operation.

The separate `gateway/` Worker contains a parameterized database writer and a diagnostic-only handler. The checked-in configuration deliberately has no Hyperdrive ID or hostname and disables public access. Deploy with the reviewed staging binding only. A one-time, nonce-protected live diagnostic demonstrated the exact runtime database role, narrow permissions and denial of an unapproved random identity. The diagnostic secret was then removed and workers.dev/preview routes disabled. The original WorkOS login smoke test is unaffected. There are zero legacy users, approvals and mappings in the staging database. The gateway is not yet a complete browser account-linking flow or application session issuer.

Local checks:

```sh
npm ci --prefix infra/workos-pilot/gateway
npm test --prefix infra/workos-pilot/gateway
npm run check --prefix infra/workos-pilot/gateway
cd infra/workos-pilot/gateway
npx wrangler@4.177.0 deploy --dry-run --outdir /tmp/workos-gateway-build --minify
```

Before enabling a real account-linking endpoint, implement and test the state-bound fresh legacy OAuth/PKCE sign-in, server-managed one-time WorkOS flow, CSRF protection, staging test-account approval and session/logout/revocation controls. Complete the actual dual-provider account-linking test before any production rollout.

`staging-gateway-link-check.sql` additionally verified an approved synthetic link, idempotency, collision rejection, fixed-client isolation, direct table access denial and revocation through the runtime database function. All synthetic changes were rolled back and the live staging counts remained zero.
