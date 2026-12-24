# Zertainity operating stack

Principle: one tool per responsibility, free-first while validating student adoption, no duplicate production database, and no student PII in growth/marketing or AI tools.

| Responsibility | Selected tool | Decision |
| --- | --- | --- |
| Product and development | GitHub + existing Codex/Claude Code/VS Code access | Pull requests, review, tests; no new mandatory AI subscriptions |
| Database/auth | Supabase/PostgreSQL + RLS | Keep production source of truth; self-hosted staging proof in infra/supabase-self-host; no Neon/MongoDB migration or dual writes |
| Production and DNS | Cloudflare Pages/DNS, Vercel fallback | Retain existing deployment and security rules |
| AI guidance | Deterministic assessment engine, optional provider-backed narration/support | Keep quotas, fallbacks and privacy boundaries; no uncensored model or new local GPU service |
| Automation | GitHub Actions for deterministic jobs; existing opportunity-watch automation | No additional recurring AI token spend; consider Trigger.dev only for durable background jobs when proven necessary |
| Transactional email | Supabase Auth templates and Resend | Verify sender authentication, deliverability and quotas |
| Error tracking | Existing privacy-filtered Sentry transport | Confirm real ingestion and alert delivery; no session replay on private student routes |
| Analytics | Existing opt-in Google Analytics / Clarity | No duplicate PostHog tracking; review SPA route transitions and student privacy before any expansion |
| Availability | Public, credential-free GitHub Actions probe twice per hour; full SEO smoke daily | Replace redundant uptime tooling at beta scale; cannot guarantee independent or real-time monitoring |
| Growth and content | Existing Metricool Zertainity Instagram brand | Draft educational content and approve manually; no new Buffer account |
| Research | Official CBSE, examination and institution sources; optional Firecrawl for public data | Source/date verification; no personal lead harvesting, unsolicited bulk email or scraped student details |
| Knowledge base | GitHub README and docs, existing operational handoff | Canonical engineering documentation; keep private decisions in owner-controlled workspace |
| Payments | Deferred | Student-facing free product; establish pricing, refunds, guardian consent and lawful payment provider eligibility before integration |
| Media | Existing creative workflow | Original branded assets; no new paid image/video subscriptions without need |
| CRM and outreach | Deferred pending institutional partnerships | Track consenting institutional contacts only; avoid cold-email automation and ad targeting of minors |

## Operations
- Availability monitor checks the public homepage, careers, robots.txt, public auth and separate admin auth URL without logging response bodies, using no credentials, and retries a failed probe once. The admin host returned 403 to the initial credential-free live probe; an admin-only 401/403 is recorded as unverified, not healthy, and requires a separate authenticated monitor. Public route failures and unexpected admin errors still fail the job. The existing full SEO check remains manual and runs daily at 03:43 UTC (09:13 IST).
- GitHub Actions standard runners are free for public repositories; if repository visibility changes, review billing before continuing the schedule. Scheduled runs may be delayed or disabled by inactivity. This does not prove backend uptime, signed-in journeys or restore readiness.
- Configure GitHub workflow failure notifications and verify delivery to owners; Cloudflare billing/incident alerts are separate and their delivery must be checked. See https://docs.github.com/en/actions/concepts/billing-and-usage and https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule.
- Pending scale gates: actual encrypted offsite production backups, persistent isolated staging, live endpoint authorization and quota checks, database index/RLS tuning, load tests, complete account deletion, independent uptime alerting.
- No migration, signup to paid services, advertising spend, or provider credentials are authorized by this document. Choose new tools only when there is measurable unmet need.

## Scaling implementation
See [scaling gates](../infra/scale/README.md) and [private backup runbook](../infra/recovery/PRIVATE_DRIVE.md). The owner selected private Google Drive; a private runner and verified recovery evidence are still required.
