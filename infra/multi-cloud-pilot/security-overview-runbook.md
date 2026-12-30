# Staging canonical security overview

This read model is deliberately separate from authentication admission, email delivery and mutation privileges. It returns the three provider names and whether the exact canonical account is linked, approved for linking, not linked or temporarily blocked from reconnecting. It does not expose provider subject IDs, email addresses, tokens or MFA/password state. The native Supabase account remains the canonical anchor. A fresh server-verified native session and current isolated-staging eligibility are required even for reading. The caller must enforce the existing authenticated rate-limit before the database read.

The NOLOGIN settings role is distinct from the gateway and operator. No new runtime credential, public API, hosted migration or route is created. The settings adapter must not be mounted until the existing hosted identity/session and authorization gates pass. The UI must not infer password, MFA, session management or recovery availability merely from a link status; those capabilities require provider-native proof and the relevant action-specific release gate. A disconnect status is not proof of remote provider session revocation.

CI uses synthetic users in local PostgreSQL and in-memory adapters only; no real account or production configuration is changed.
