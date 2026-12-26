# WorkOS AuthKit — isolated staging pilot

This is a serverless proof of the authorization-code flow, not a second production login. It has no Supabase bindings, no application sessions, no privileges, no database writes, and no deployment automation. A successful exchange only confirms that a verified WorkOS user can authenticate. Production remains on Supabase Auth.

## Active staging pilot

The dedicated Zertainity WorkOS staging project and Cloudflare Worker were provisioned on 2026-12-26. The pilot origin is https://zertainity-workos-pilot.johanmanoj2009.workers.dev and WorkOS permits only its exact callback. The deployed Worker uses explicit public-PKCE mode with the staging client ID, no API key, no production bindings, and disabled preview URLs. Checked-in configuration remains inert; deployment values are set separately. This public test endpoint must not receive real student data and does not create an application session. A real human sign-in and callback is still required to verify the provider integration.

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
