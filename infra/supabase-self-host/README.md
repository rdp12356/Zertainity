# Zertainity self-hosted Supabase staging

This is an **isolated proof of compatibility**, not a production deployment. Do not import actual accounts, credentials, database dumps, tokens, or OAuth secrets into GitHub Actions, public repositories or developer laptops. The current hosted project remains authoritative.

## Reproducible test

Official Docker stack: https://github.com/supabase/supabase/tree/8b27d1be85eee42d35d96618bb1d1c060b667e9d/docker (pinned source commit). Upstream currently uses Postgres 17, Envoy, Auth, PostgREST, Storage, Realtime, Studio, the official PgBouncer transaction-pooler alternative and Edge Runtime. Prepare on a private Linux host with Docker Compose >= 2.24.4, Git, Node >= 16, OpenSSL, Python 3 and sufficient CPU, memory, SSD.

```bash
bash infra/supabase-self-host/prepare.sh /absolute/new/private-directory
cd /absolute/new/private-directory/stack
bash /absolute/path/to/Zertainity/infra/supabase-self-host/wait-healthy.sh
```

The stock Supavisor startup failed its smoke test; this trial uses the pinned upstream PgBouncer override rather than skipping pooling health. The smoke test also sends an authenticated SQL query through the pooler. All published ports bind only to 127.0.0.1; no public gateway or Studio access. The workflow uses this same stack with dummy data and deletes the disposable volumes. Never run the workflow's teardown command against real production. No third-party credentials are required by the smoke test.

## Production migration gates — do not switch before all are checked

1. Provision an approved persistent server or HA architecture, separate staging and production, private network, TLS API endpoint, scoped firewall, dashboard and database reachable only via private administrator access. Do not serve a public all-path gateway that exposes Studio/metadata; explicitly allow only required API routes. The loopback smoke config is not a production architecture.
2. Review upstream advisories and pin images by digest before production. Verify Postgres, Auth and Storage migration compatibility; use Postgres 17. Run an isolated restoration rehearsal following https://supabase.com/docs/guides/self-hosting/restore-from-platform. Preserve user UUIDs, profiles, password hashes, identities, RLS, grants, functions, triggers and extensions. Reset default grants per the official restore guide. Never discard incompatible auth data merely to get a successful import. Encrypt backups, restrict file access and test their restoration; keep dumps out of CI/Chat/Git. Choose reauthentication or session migration deliberately; invalidate restored sessions before opening the service if required by security review.
3. Reconcile all deployed function slugs against Git and `supabase/config.toml` (a live inventory found list-users-v2 not listed in config). Preserve per-function JWT verification and in-handler authorization/rate limits; don't globally disable JWT verification. Copy current code plus required secrets using the private secret manager; test each endpoint including Admin Studio. Validate legacy/opaque key and asymmetric token compatibility across client, gateway and functions.
4. Configure Google, GitHub and Azure OAuth with new callback hostname while retaining existing callbacks until rollback period ends; test email/password, OTP, reset, verification, branded templates, MFA, admin authorization and all roles. Configure SMTP, verified sender domain and email rate limits. Reconcile storage objects/buckets and access policies separately from database rows.
5. Validate app and admin deployments with separate staging env values. Change VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY only after staged testing; update exact HTTPS/WSS CSP endpoints in public/_headers and vercel.json, CORS allowlists, PDF service, Cloudflare/Vercel functions, jobs, webhooks and redirects. Never publish a secret/service-role key or widen CSP to all hosts.
6. Establish load tests with synthetic users: record simultaneous requests, p95 latency, error rate, pooler saturation, CPU/RAM/IOPS, disk and egress. Test signup/OTP abuse prevention and rate limits. Establish a capacity budget and scaling policy; one million registered users is not one million concurrent users. Approve target peak load before cutover.
7. Set monitoring, incident alerts, encrypted offsite backups plus WAL archiving/PITR, tested restore, database HA/replica strategy and upgrade patch window. RPO/RTO must be measured and signed off; a single VPS is a single point of failure.
8. Freeze writes for final consistent sync (or use tested replication), verify counts and access policies, test all app flows then switch API settings. Keep hosted database intact and read-only for rollback; rolling back after writes on new database requires reconciliation, not simply changing DNS. No destructive cleanup until backups and verification are approved.

## References
- https://supabase.com/docs/guides/self-hosting/docker
- https://supabase.com/docs/guides/self-hosting/restore-from-platform
- https://supabase.com/docs/guides/self-hosting/self-hosted-auth-keys
- https://supabase.com/docs/guides/self-hosting
