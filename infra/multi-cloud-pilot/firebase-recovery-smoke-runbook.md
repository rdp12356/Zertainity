# Phase 31 — Firebase email verification and recovery smoke (staging only)

This optional step exercises the actual Identity Platform email action lifecycle without sending mail. It is not a public endpoint or browser UI, does not use any production account, and is not evidence of SMTP delivery. It creates one fresh random UID with a reserved `example.invalid` address, checks the initial unverified ID token, generates a verification link using the Admin SDK, consumes the code via the end-user REST API, checks that it cannot be reused, verifies new ID-token claims, validates the password-reset code's purpose and exact recipient, resets the password, checks that the code cannot be reused, rejects the old password and validates the new session. It independently checks deletion of the exact fixture even after ambiguous creation; the cleanup identifier is printed only if deletion cannot be verified.

## Operator gates

- Existing protected `firebase-staging` environment and exact staging branch/workflow WIF restriction must remain in place.
- Keep `FIREBASE_STAGING_SMOKE_ENABLED` and the new `FIREBASE_STAGING_RECOVERY_SMOKE_ENABLED` opt-ins off except during an explicitly authorized synthetic test. The recovery step runs only if the existing smoke job succeeds.
- In addition to the original four temporary Firebase user permissions, the existing staging-only service account requires **firebaseauth.users.sendEmail** to generate action links. Do not grant a broad predefined administrator role or extend the federation to any other environment. Remove this extra permission and disable both opt-ins after the run, following the existing staging credential cleanup instructions. No IAM change is performed by this PR.
- The web API key must match the key embedded in links generated for the default staging Firebase Hosting action handler. Custom action domains, tenants, redirects, or mismatching keys intentionally fail closed; review them separately rather than loosening validation.
- Do not paste the URL, OOB code, sign-in tokens, passwords, or credentials into logs, issues, or chat. No actual verification or reset email is requested or delivered.
- If cleanup reports an identifier, independently inspect the exact generated UID and its exact reserved address in staging before deleting it. Never remove a real account. A failure or skipped step is not a passed live gate.

Official documentation:
- https://firebase.google.com/docs/auth/admin/email-action-links
- https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/sendOobCode
- https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/resetPassword
- https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/update
- https://docs.cloud.google.com/identity-platform/docs/access-control

Local: `node --test infra/multi-cloud-pilot/gateway/firebase-recovery-smoke-check.mjs`. Mock tests validate safety controls and cannot establish real Firebase behavior. Real email inbox delivery, onboarding, hosted canonical linking, WorkOS token exchange, actual cross-account isolation, and all production activation checks remain independent gates.

## Staged settings password-change adapter

The isolated `changeFirebasePassword` contract now returns `changed`, `denied`, or `indeterminate`. It requires the staging project, a verified password-enabled user, exact current SDK user object and verified email, trusted canonical native-session/link authorization before and after reauthentication, and one protected rate reservation before attempting credentials. No password or credential is passed to the canonical/rate callbacks. They must be bound to trusted server checks, not browser-supplied identity assertions. After a remote mutation begins, an error is ambiguous: do not automatically resend the update or silently switch providers. Ask the user to check the new credential through the native provider flow; the UI must not claim success unless confirmed.

This is a staged contract and fixture-tested only, not a deployed settings integration. Canonical disconnect/session changes may still race the already-authorized provider call; the app must not describe this as an atomic cross-provider operation.
