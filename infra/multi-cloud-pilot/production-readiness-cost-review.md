# Production readiness and capacity review

This is a planning review for Zertainity's managed/serverless authentication architecture, not a production approval, invoice, or load-test result. Pricing is USD, before tax, based on the providers' published pages reviewed in December 2026. Recheck at every rollout and verify the actual billing organization and enabled features. Do not activate a billing instrument, paid feature, quota expansion, live route, or production migration as part of this review.

## Identity and cost architecture

- Keep the canonical account and authoritative data in Supabase. Existing Supabase identities stay on their original issuer. Firebase and WorkOS are independently verified external credentials; use the reviewed exact-subject linking process, not email equality. A provider outage can suggest only an already linked healthy method; it cannot move passwords, create an identity, or issue a new session. New registration routing may select an approved issuer before enrollment, but absolutely must not move a user to another provider merely because a quota is reached.
- WorkOS AuthKit can be inexpensive at high MAU, but use of its JWTs against Supabase's data API may still count toward Supabase's third-party MAU quota. Budget for both identity-provider and relying-party counters. Confirm actual WorkOS third-party metering and organization aggregation with Supabase before estimating savings. Do not assume cross-issuer deduplication, stack free projects to circumvent limits, or infer capacity from number of registered accounts.
- Keep newsletter opt-in and transactional authentication delivery separate. Never send newsletters to authentication recipients by default. Reserve authentication delivery for verification/recovery and pause promotional work under quota pressure.

## Published planning limits (not measured project headroom)

| Service | Free quota or base plan | What requires a separate decision |
| --- | --- | --- |
| Supabase Auth | 50,000 native MAU on Free; 100,000 native MAU on Pro; $0.00325 per excess Pro native MAU | Pro starts at $25/month; compute, disk, egress, storage, backups and other services are separate; quotas need actual organization review |
| Supabase third-party authentication | 50,000 third-party MAU on Free; 100,000 on Pro; $0.00325 per excess Pro third-party MAU | Count distinct external identities as the provider measures them; verify precise WorkOS billing and duplicate handling before launch |
| Firebase Authentication | Base product email/social sign-in differs from Identity Platform upgrade; published Spark verification/reset quotas 1,000 and 150 emails/day, email-link sign-in 5/day | Identity Platform on Spark: 3,000 DAU for most tier-1 sign-in methods and 2 DAU for SAML/OIDC; Blaze has tiered MAU charges beyond 50,000 tier-1 MAU; SMS and upgrades require their own review. Do not enable billing for MFA |
| WorkOS AuthKit | First 1,000,000 MAU free; staging not billed; $2,500/month per additional million per published pricing | Enterprise SSO/Directory Sync billed per connection, custom domains and other add-ons separate; published SSO 1–15 connections $125 each/month |
| Cloudflare Workers | 100,000 incoming requests/day, 10ms CPU/invocation on Free | Paid minimum $5/month including 10M requests/30M CPU-ms per month, then usage-based charges; other Workers resources/services may meter separately. Account-wide caps can affect unrelated Workers |
| Resend transactional | 3,000 emails/month and 100/day on Free | Paid tiers, overage and marketing contact limits separate; authentication verification/recovery and newsletter confirmation can consume the transactional quota |
| Vercel | Review actual account and deployment plan | Hobby is restricted to personal/non-commercial use under published terms. For a commercial launch choose a compliant plan/provider, not an assumption of perpetual free hosting |

References (official pricing/documentation; refresh when enabling any service):

- Supabase native MAU: https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users
- Supabase external MAU: https://supabase.com/docs/guides/platform/manage-your-usage/monthly-active-users-third-party
- Supabase third-party authentication: https://supabase.com/docs/guides/auth/third-party/overview
- Firebase Authentication and Identity Platform: https://firebase.google.com/docs/auth
- Firebase quotas: https://firebase.google.com/docs/auth/limits
- WorkOS: https://workos.com/pricing and https://workos.com/authkit
- Cloudflare: https://developers.cloudflare.com/workers/platform/pricing/ and https://developers.cloudflare.com/workers/platform/limits/
- Resend: https://resend.com/pricing
- Vercel: https://vercel.com/legal/terms

### Illustrative Supabase-only identity line item

For planning, assume one Supabase Pro organization with 100,000 included native MAU and 100,000 included third-party MAU, a $25 base subscription, and $0.00325 for each excess Pro MAU in each counter. These are independent scenario assumptions, not a bill or evidence that each account/provider's counters deduplicate. Exclude all compute/storage/data/email/AI/hosting taxes and extra project costs. A single external issuer's own charge is separate.

| Monthly active identities | All native | All external | 50:50 split, disjoint identities |
| ---: | ---: | ---: | ---: |
| 10,000 | $25 | $25 | $25 |
| 50,000 | $25 | $25 | $25 |
| 100,000 | $25 | $25 | $25 |
| 250,000 | $512.50 | $512.50 | $187.50 |
| 1,000,000 | $2,950 | $2,950 | $2,625 |

Example at 1M external identities: 900,000 excess × $0.00325 = $2,925, plus $25 base = $2,950 **even if WorkOS AuthKit itself costs $0**. Counts can be higher if linked identities are separately metered; verify provider dashboards. This model does not recommend deliberately splitting accounts to dodge pricing. Free projects may be sufficient at low measured usage but do not provide a million-user production capacity guarantee. Two separate hosted projects also consume compute/quotas. No availability SLA or performance promise is implied by a free quota.

If 1M MAU each generate only four Worker invocations per month, that is 4M/month, about 133,333/day over 30 days, already above the 100,000/day Free limit even before peaks, retries, abuse, or unrelated Workers. Measure actual p95/p99 CPU and daily peak invocations; do not use the staged 30 starts/60 completions per minute as a production threshold. Similarly, 100 verification/recovery/confirmation emails on a busy day can exhaust Resend Free; auth mail must take priority and new registration must explain any temporary limit rather than silently reroute existing users.

## Release criteria and ownership

**Not yet release-ready.** Keep all external gateway paths disabled and PR draft. Do not put real student data in staging.

1. Auth integration: actual WorkOS keyless token exchange, pinned issuer/JWKS/client and cryptographic verification, third-party data API reject/accept matrix with malformed/expired/wrong issuer, real two-synthetic-account linking and unlink race/replay checks. Verify exact provider-specific password change and recovery, MFA factor enrollment/verification/removal, selected WorkOS session revocation and Firebase account-wide refresh revocation with their independent semantics. Verify behavior of already-minted JWTs until expiry.
2. Database: review staging migrations and ownership/grants against actual managed PostgreSQL (isolated CI is not hosted proof), deploy only approved staging changes, check native/external identity resolution and every RLS policy for canonical identity rather than email or raw external subject. Verify cross-account access with actual provider tokens, privilege and disabled-account transitions, exact session, data isolation, least-privilege database role, no service key in browser, no production privilege expansion. Recheck zero-fixture teardown.
3. Availability: establish measured timeouts, circuit breakers and fresh quota signals; exercise provider outage, timeout, stale/malformed metrics, DB outage, uncertain outcomes and recovery, no fallback login via unverified identity. Use small approved synthetic staging loads only. Record p50/p95/p99 latencies, error rate, auth request and email volume, DB pool utilization, query CPU, capacity of the strict shared admission boundary; never infer million-user scalability from a few fixture tests.
4. Security and privacy: enforce explicit consent, anti-CSRF, input/response bounds and rate budgets; no tokens, password, OTP, student marks or raw identifiers in diagnostics. Configure separate keys/environments, verified email sending domains and least-privilege roles. Review session revocation limitations, recovery and privileged accounts, RLS, secret scans, dependency audit, incident/rollback procedures, retention/deletion and restore tests. Restore tests and load tests must use disposable staging data.
5. Costs: before rollout inventory exact billing plan/organization, measured MAUs for native and each external issuer, daily auth emails and marketing contacts, peak Cloudflare requests/CPU, Supabase DB/storage/egress/backup estimates and hosting terms. Set warning thresholds at 50/75/90% and hard limits where supported; watch the provider's own quotas and avoid shared-account shutdown side effects. Define a user-safe registration pause at budget limit, an authenticated recovery route, escalation owner, and measured cost dashboard. This is a policy recommendation, not activated settings. No paid upgrades or overages without owner authorization.

All five release gates need evidence and signed-off operating limits. The current pilot has isolated database/CI regressions and partial real provider smoke evidence, but no full live isolation/load/cost dashboard or production-ready authorization proof. 
