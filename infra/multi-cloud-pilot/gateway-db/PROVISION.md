# One-day staging pilot

Run npm ci and node --test here on a trusted machine with direct staging Postgres access. Supply STAGING_DB_PASSWORD (staging postgres user) and CLOUDFLARE_API_TOKEN (Hyperdrive edit for the pinned account) from a secret manager. Use NODE_EXTRA_CA_CERTS for the trusted Supabase CA if needed. Keep debug tracing disabled.

Run node provision.mjs --check first. This checks roles and existing configurations only. Run node provision.mjs --apply once for a 24-hour test window. The output lists AUTH_GATEWAY_DB and AUTH_SETTINGS_DB config IDs in order. No Worker bindings, routes or public endpoints are changed.

On error or interruption inspect both new roles and named configurations manually. A lost API response can leave an untracked resource. At teardown remove pilot bindings, disable both roles using ALTER ROLE with NOLOGIN PASSWORD NULL, delete only the two newly created configs and verify sessions have drained. Password expiry does not terminate sessions. Leave zertainity-workos-staging untouched. Re-run preflight before another pilot.
