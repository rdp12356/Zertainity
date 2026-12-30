# Phase 32 — WorkOS staging transport preflight and freshness hardening

The previous genuine AuthKit browser code was captured but the temporary Worker failed before receiving an HTTP response from WorkOS. This keyless diagnostic runs on a GitHub-hosted runner against the **pinned staging public client**. It performs a discovery GET, an independently pinned JWKS GET, and a single POST containing an intentionally invalid random code and unrelated random PKCE verifier. No real authorization code, user, email, SDK secret, session, key material, or response body is logged. No redirect is followed. A 400/401 demonstrates only that the request reached an endpoint and was rejected; it does not demonstrate a successful PKCE token exchange or identify the exact cause of rejection. A failure to match the default issuer/JWKS must be investigated with the environment's issuer setting; never derive trusted endpoints from a token or disable issuer checks.

This workflow uses only the existing GitHub-hosted public repository runner, no paid service or provider credential. It is separate from application CI so provider downtime is visible rather than mistaken for a failed unit regression. It runs on relevant changes to the exact staging branch, not production or fork PRs. The diagnostic's network result is specific to that runner, not proof of Worker egress.

The staged WorkOS exchange also now checks actual wall-clock time when verification finishes by default, rejects a token that expired or became stale during verification and rejects fractional JWT timestamps, and bounds the upstream response to 128 KiB before parsing. The existing route remains closed. Synthetic tests cover the transport and authentication logic; no access token or real user was created by the diagnostic.

## Remaining live gate

The genuine browser flow still requires a fresh, explicitly authorized synthetic WorkOS identity and exact temporary callback registration with a keyless PKCE flow. Once the callback produces a real code, the existing smoke must verify the exact same user, genuine signed token and isolated Supabase acceptance, then remove the disposable identity/session and callback and restore the closed route. A successful invalid-code preflight is not enough to enable or merge production authentication. No configuration or paid plan change is implied.

Official documentation:
- https://workos.com/docs/reference/authkit/session-tokens/access-token
- https://workos.com/docs/reference/authkit/authentication/code
- https://workos.com/docs/authkit/reauthentication
