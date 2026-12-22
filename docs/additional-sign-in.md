# Public sign-in provider activation

Existing email/password, Google and GitHub authentication remain unchanged. Passwordless email sign-in and explicitly requested passwordless registration use Supabase Auth; the hosted magic-link template should contain both the single-use code and confirmation URL, as in the repository template. Existing-account login must never create users.

Optional Microsoft and Apple buttons are hidden by default. Do not enable their public Vite flags until the provider is successfully configured in the hosted Supabase Auth dashboard and an end-to-end test passes. Keep provider secrets only in the provider/Supabase consoles, never Vite environment variables.

- Microsoft: [Supabase Azure guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure). Configure Microsoft Entra application accepting the intended personal and school accounts, exact Supabase callback URI, public app site, and email scope. Configure Microsoft's optional `xms_edov` claim in the ID token and access token before enabling, to protect against unverified-domain account impersonation. Keep email verification and Studio privileges unchanged. Do not request mail, files or directory permissions.
- Apple: [Supabase Apple guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple). Configure the Apple Services ID, approved domains and callbacks; manage secret rotation and any developer membership requirements.
- Ensure the hosted redirect allowlist includes the exact public deployment's /auth callback, not arbitrary wildcards.
- Configure VITE_AUTH_MICROSOFT_ENABLED=true and/or VITE_AUTH_APPLE_ENABLED=true in the target public hosting environment only after verification. Rebuild. Do not expose new methods in Studio.
- Verify sign-in, cancellation, an existing user's identity handling, verified email, logout, and RLS/Studio denial for a normal account. Keep the flags false if these tests fail.
