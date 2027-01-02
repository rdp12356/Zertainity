# Authentication bot protection — staging only

Do not change production, DNS, paid plans, or existing provider settings. The frontend flag remains off by default. Code and mocked tests are not proof of live enforcement.

## Supabase (native CAPTCHA)
Supabase supports Cloudflare Turnstile and hCaptcha, not Google reCAPTCHA:
https://supabase.com/docs/guides/auth/auth-captcha
Turnstile free plan: https://developers.cloudflare.com/turnstile/plans/

1. In Cloudflare Turnstile, create a **free** managed widget restricted to the exact isolated staging preview hostname. Never use a broad wildcard or a production hostname.
2. In Supabase **ukkqhhwsshbathamszbi only**, configure Auth > Attack Protection > CAPTCHA, provider Turnstile, and enter the widget secret in the Supabase dashboard (never in Git, Vite, screenshots, or chat).
3. In the isolated staging preview only, set VITE_AUTH_CAPTCHA_ENABLED=true, VITE_AUTH_TURNSTILE_SITE_KEY to the public site key, and ensure VITE_SUPABASE_URL points to the above staging project. Coordinate the configuration changes to avoid breaking the preview; never promote those flags to production.
4. With authorized synthetic recipients, verify missing, invalid, replayed and expired tokens are rejected by direct API calls and valid fresh tokens work for email/password login, signup, recovery, verification resend and email-code issuance/resend. Check the actual hosted Supabase endpoint behavior: if any endpoint does not enforce CAPTCHA, do not claim it is protected. OTP exchange and OAuth redirects retain provider-native rate limits/security; they do not consume a Turnstile token. Verify no real email, token, secret or password is logged.
5. Run all previous staging authentication gates again. If protection is misconfigured, keep the isolated preview inaccessible rather than silently bypassing it. Revoke the test widget secret and disable the staging flag/provider setting after the test window if not maintaining staging enforcement.

## Google reCAPTCHA gateway admission (not a deployed route)

Google reCAPTCHA Essentials documents 10,000 no-charge assessments/month across the organization:
https://cloud.google.com/security/products/recaptcha
https://cloud.google.com/recaptcha/docs/create-assessment-website
Never attach billing, enable auto-upgrade, create a paid plan or assume remaining organization quota. The project must remain isolated and an administrator must confirm no-charge eligibility and shared quota **before** opt-in.

The server-only recaptcha-admission module binds assessments to zertainity-staging, a single exact staging preview hostname, server-derived actions, recent single-use tokens and minimum risk score 0.7. It reserves existing SQL admission capacity before every assessment (max 100/day; up to 3100 in a 31-day month **for this gateway**, not an organization-wide guarantee). No automatic retry, no refund on failure, no credential logging; missing configuration or unavailable assessment fails closed. The free-only attestation is an operational gate, not an automated check of billing. Keep disabled if organization-wide eligibility or remaining allowance is unknown. The existing staging gateway has no public admission route; this module is a prerequisite for a later reviewed route, not an enforcement claim. When provisioning, use an exact preview hostname restricted key, API-restricted server-only assessment credential from the staging project, and trusted ingress abuse controls. Never add the secret to any VITE variable. Test via a synthetic staging client only; verify bypass attempts against every actual provider endpoint before opening admission.

## Firebase / WorkOS

Firebase web phone sign-in uses its native reCAPTCHA; Identity Platform's email/password reCAPTCHA Enterprise audit/enforce may require billable features. Do not enable phone SMS, Identity Platform upgrade, billing, or reCAPTCHA paid tiers under the zero-cost requirement.
https://cloud.google.com/identity-platform/docs/recaptcha-enterprise

WorkOS AuthKit has provider-native Radar bot controls. Review the current staging plan and supported controls; do not activate a paid service. Hosted OAuth cannot be made CAPTCHA-protected by adding a client-only widget to Zertainity. Verify provider-native controls, callback state, rate limiting, and direct-endpoint bypasses before any staged promotion.
https://workos.com/docs/radar

Existing provider identity/linking semantics remain unchanged. No production promotion until live tests, security review, and rollback evidence exist.
