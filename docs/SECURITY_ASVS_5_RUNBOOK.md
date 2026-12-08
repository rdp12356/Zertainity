# Zertainity security assurance and release runbook

Updated 2026-12-09. Scope: OWASP ASVS 5.0.0 Level 2 target, selected Level 3 controls for administration and student records. This is a working assurance record, not a certification. Provider configuration and independent verification are required. Keep detailed live vulnerabilities, secrets, and student records in private incident tickets, not this public repository.

## Scope and trust boundaries

Browser SPA and administrative host -> Cloudflare Pages -> Supabase Auth/Data API/Edge Functions -> PostgreSQL/RLS and storage. Edge Functions separately call AI/email providers and the authenticated PDF renderer. CI runs in GitHub Actions. Public career and education catalogs are distinct from private assessment histories, profiles, session credentials, shared-result capability links, impersonation credentials, audit logs and provider secrets.

Production source is ui-revamp; historical main Pages deployment and all other Git refs must be treated as independent until verified. Do not connect an unreviewed preview to production data or production secrets. Do not run arbitrary historical branch scripts during an audit.

## Evidence and control status

Statuses: verified = narrow stated test or configuration inspected; partial = implementation or incomplete verification; blocked = missing isolated environment/provider evidence; failed = known unmet requirement; N/A = genuinely absent feature only. Never interpret one pass as ASVS-wide certification.

| Control area | Status | Evidence / required follow-up |
| --- | --- | --- |
| Input validation, encoding and API request limits | Partial | Shared bounded UTF-8 JSON reader and message schema tests; review all remaining handlers, HTML/PDF template interpolation and metadata; add HTTP integration and adversarial tests. |
| Browser security, cache and origin | Partial | Response headers, no-store on private routes and Edge APIs, restricted dev hosts; verify actual headers on every host and route, test report-only CSP and remove inline-script allowances without breaking consent, OAuth or ads. |
| Authentication and sessions | Partial | Verified-email bootstrap and authenticated PDF request checks; verify OAuth/recovery, credential stuffing, session expiry/revocation and replay with isolated accounts; enforce MFA and recent reauthentication for privileged actions after enrollment/recovery testing. |
| Authorization and RLS | Partial | Live table/policy/function metadata reviewed; isolated pgTAP suite covers own/cross-user history, profiles, role escalation, anonymous sharing and administrator access. Test every write, RPC, storage and suspended-session path, and gate release on successful replay. |
| Impersonation tokens | Partial | 256-bit randomness and SHA-256 digest tests; creator and consumer functions must deploy together. Verify atomic single use, expiry, authorized actor, target restrictions and audit trail. Expire old outstanding tokens at coordinated release; rollback both functions together. |
| AI security and privacy | Partial | Reject privileged client message roles; remove identity summary and unrecognized root fields from narration; provider timeouts and quota paths. Allowed nested fields can still include personal data. Add field-level projection, redaction, prompt-injection abuse tests, provider retention review, consent and spending controls. Treat generated content as untrusted, no authority for privileged operations. |
| File upload/OCR | Blocked | Determine whether upload/import features are active, inspect bucket ACLs and all consumers. Do not enable student OCR until private quarantine, size/magic-byte/MIME validation, malware scanning, decompression limits, isolated parser, signed access, retention and deletion are proven. |
| Cryptography and secret management | Partial | TLS and random hashed one-time tokens; public-env build guard. Field-level AES-256-GCM and key rotation are not verified/implemented. See design below. |
| Network, TLS, DDoS/WAF | Partial | Inspect actual edge settings, custom rules and managed-rule enforcement; test rate limits against owned staging only. Direct Supabase/renderer origins need independent authorization/rate limits; edge WAF does not cover them automatically. |
| CI/CD and software supply chain | Partial | Pinned actions, locked install, npm audit, secret scanning, CodeQL, typecheck, tests, build and branch inventory. Add independent Python/container dependency scans, verified tool download hashes, SBOM, protected environments, signed release provenance, enforce branch rules and approval. Audit all stale refs before reactivation. |
| Monitoring, audit and incident response | Partial | Privacy-minimizing browser telemetry and database audit paths; verify actual alerts, privileged audit completeness, integrity, log retention, incident drill and unauthorized-access alerts. Never log tokens, full assessment payloads or student identity unnecessarily. |
| Backups and disaster recovery | Blocked | Confirm backup tier, create encrypted off-site backups via approved process, test restoration in separate environment; define RPO/RTO with owner. Never put backup dumps or keys in GitHub. |
| Student privacy | Partial | Review data inventory, purpose, minimization, deletion, retention, third-party processing, and rights. Indian DPDP Act/Rules require assessment of applicable phased obligations including verifiable parental consent for children, restricted tracking/targeted ads, breach handling and cross-border processing. Obtain legal review; a policy notice is not consent verification. |
| Post-quantum readiness | Partial | Crypto inventory and migration policy below. TLS 1.3 support is not proof of negotiated PQC end-to-end. Verify provider/client negotiation and key lifecycle. |
| Full ASVS verification | Blocked | Map every applicable v5.0.0 requirement to evidence, perform independent authenticated tests and sign off exceptions. |

## AES-256-GCM and key management design

Do not encrypt public catalogs, password hashes, or random verification tokens that should be hashed. Existing browser-to-database reads/writes for private fields make transparent app-layer encryption a design migration, not a safe drop-in patch. Introduce authorized server-side read/write boundaries first. For approved sensitive fields use a maintained provider KMS and envelope encryption: 256-bit DEK, cryptographically random unique 96-bit nonce per encryption under a given key, AES-GCM 128-bit authentication tag, versioned format with key ID, and associated data binding record, tenant/user, field, and schema version. Never ship keys to VITE_ variables. Keep KEKs in an external KMS; use least-privilege service identity, separate dev/stage/prod keys, rotation and access audits. Implement transactional migration with dual-read compatibility, new-write encryption, monitored backfill, restore/rotation tests and a rollback plan that retains required old keys. Do not delete plaintext before backups, migration verification and rollback approval. Never treat encrypted fields as authorization checks. No custom algorithms or layered encryption.

## Post-quantum readiness

Inventory TLS key agreement/certificates, Auth JWT signing, OAuth, email, backup encryption and service-to-service credentials. Follow NIST FIPS 203 (ML-KEM), 204 (ML-DSA), 205 (SLH-DSA) and provider-supported standardized hybrid TLS. Do not replace managed authentication with experimental algorithms. Prefer TLS 1.3 where compatible, test hybrid negotiation with supported clients, and record upstream coverage separately. AES-256 remains appropriate for symmetric encryption; PQC is not an extra AES layer. Maintain crypto-agility, vendor support evidence and rotation procedures.

## Release and rollback

1. Require clean CI on exact candidate SHA: locked dependencies, lint, TypeScript for browser/config, Deno Edge typecheck, Jest, CodeQL, full-history secret scan, dependency gate, production build, isolated DB migration replay and pgTAP. No disabling scanners or suppressing failures.
2. Use separate staging project or disposable local Supabase; seed synthetic A/B students, editor, admin and owner; verify signup/login/recovery/OAuth, MFA, deny/allow matrix, PDF download, quotas, one-time links, upload paths and every public/private route. Test zero real student records.
3. Review migration drift (including reconstructed historical views) and obtain restore evidence. Historical replay correction preserves the migration version and only creates missing views; do not rerun applied production migration. For production schema changes use new, tested forward migrations.
4. Approve explicit provider changes and costs; record previous settings and commit/deployment IDs privately. Deploy Edge changes as coordinated groups and verify logs with synthetic traffic. Release frontend only after approvals. Restrict old preview origins and obsolete deployments after identifying legitimate consumers.
5. Roll back frontend to last known-good Pages deployment; redeploy previous compatible Edge versions together, revoke outstanding impersonation tokens after rotation, and use tested compensating migrations rather than destructive down scripts. Restore a backup only with approved recovery decision. Keep emergency contact/incident runbook and evidence private.
6. If incident: restrict affected entrypoint and access, rotate compromised credentials, revoke impacted sessions, preserve tamper-resistant logs, assess student-data impact, notify responsible maintainers/legal and meet applicable reporting duties. Restore from verified clean state and run post-incident review.

## References

- https://owasp.org/projects/asvs/
- https://github.com/OWASP/ASVS/releases
- https://csrc.nist.gov/projects/post-quantum-cryptography
- https://developers.cloudflare.com/ssl/post-quantum-cryptography/
- https://supabase.com/docs/guides/auth/password-security
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/guides/deployment/ci/testing

## Branch governance

Inventory workflow checks fetched branch histories and audits distinct lockfiles without executing branch code. A successful inventory means the scan ran, not that all branches are safe. Keep historical refs read-only/archive after owner review, update active branches by branch-specific tested PRs, refresh Dependabot PRs from the hardened base, and require green security checks and protected branches for releases. Never bulk force-push divergent branches. Current production deployment must not be advanced merely because another branch passes.
