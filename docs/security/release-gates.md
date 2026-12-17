# Zero-cost security release gates

This checklist is a release gate, not a certification. Never copy production data, tokens or keys into public GitHub logs or CI artifacts.

## Safe deployment order

1. Obtain a verified owner session and a second independently controlled recovery administrator. Confirm both can use a TOTP authenticator on the intended origin. Never store authenticator secrets or backup keys in GitHub.
2. Deploy only the enrollment UI to a preview or a separate enrollment-only release first; test enrollment, challenge, refresh, sign-out and recovery with synthetic accounts. Before enabling enforcement, verify every intended privileged user is enrolled, or explicitly revoke privileges for accounts that no longer require them.
3. On a disposable local/staging database, restore a schema and synthetic fixtures. Apply staging-mfa-and-storage.sql and verify anonymous, own-row, cross-account, administrator AAL1/AAL2, owner and service-role cases. Verify rollback-mfa-policies.sql restores the pre-change permission model. Do not apply to production until these checks pass.
4. Run strict TypeScript, build, unit tests, CodeQL, Semgrep, Gitleaks, Trivy, OSV, npm audit, pip-audit, Bandit, and a local passive ZAP scan. Review findings, not only job conclusions. Conduct authenticated authorization and browser integration tests separately.
5. Configure import-files as private via supported Storage API/dashboard, verify no unexpected public consumers and validate upload/download authorization.
6. For database field encryption, inventory every reader/writer, including export, admin review, sharing, analysis and PDF. Start with a versioned ciphertext column; restrict access to a server-side authorized read/write path. Do not replace or erase existing plaintext until migration, compatibility, encrypted backup restoration and rollback have been proven. Use the field keyring with cryptographic context binding. Keep active and prior key versions in server-side secret storage, never in frontend env or repo. Test rotation with synthetic records before migrating real data.
7. Test an encrypted backup restoration in an isolated environment, including auth metadata, schema, data, storage and key availability. Record actual RPO/RTO and restore evidence. Do not claim backup recovery solely from having a backup file.
8. Deploy in stages; inspect the live application, edge function versions, headers and auth. Test sign-in, assessments, history, sharing, PDF and admin routes. Roll back the affected component on failure; do not disable access controls to make tests pass.

## Remaining hard prerequisites

MFA enrollment requires real account holders and their authenticator devices. Production key provisioning and offline recovery require a trusted key custodian. Authenticated testing requires isolated accounts and an approved environment. Do not create paid services or send real student information to public CI or third-party scanners.

A successful passive local ZAP scan does not establish production penetration-test coverage. AES-GCM export encryption is not database-wide encryption or end-to-end encryption of server-side AI workflows. No claim of FIPS or ASVS certification is made.
