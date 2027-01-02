# Branded authentication and newsletter rollout (staging first)

## Google OAuth name and logo

The mobile Google account chooser can show the Supabase callback hostname until Google approves the OAuth app branding. Configure the existing Google Auth Platform project associated with the production Google client's project number **354549780741**, not the unrelated Firebase staging project. Confirm the Google OAuth client matches the client already configured in Supabase before editing. Keep the client ID, secret, allowed origins and callbacks unchanged.

- Branding: https://console.cloud.google.com/auth/branding?project=354549780741
- App name: Zertainity
- Logo: `public/zertainity-email-logo.png` (existing brand, 256×256 PNG)
- Homepage: https://www.zertainity.in/
- Privacy: https://www.zertainity.in/privacy-policy
- Terms: https://www.zertainity.in/terms-of-service
- Support: retain the existing monitored address until the Google console offers a verified, monitored @zertainity.in address.
- Verify domain ownership through Search Console using the existing owner account. Verify Branding in Google Auth Platform and wait until Google approves the draft branding. Retry an incognito Google sign-in on desktop and mobile without requesting any additional OAuth scopes.

Google Cloud Console returned HTTP 403 in the remote browser, so branding is **not changed or submitted**, and no callback or OAuth credential was changed. Brand verification controls app name/logo; the account chooser may still show an OAuth handler domain in some screens. Do not remove a required Supabase callback or claim ownership of supabase.co. A Supabase custom domain is a separate optional paid feature; the free plan should not be upgraded without approval.

Docs: https://supabase.com/docs/guides/auth/social-sign-in/auth-google ; https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification

## One branded login experience

Use the existing custom /auth page with email and password, one-time email code/magic link, Google, GitHub, and Microsoft/Apple only when their tested configuration flags enable them. The verification resend screen uses the official Supabase signup resend, generic account-independent feedback and a local cooldown; server-side email rate limits still apply. Studio remains restricted to verified Supabase admin accounts. No new provider routes or implicit account linking are exposed. The status-only roadmap is gated by the staging project URL and VITE_AUTH_PILOT_STATUS_ENABLED; it does not enable Firebase, WorkOS, SMS, passkeys or MFA. Actual integrations require real provider verification, account linking, full recovery and independent security tests.

## Sender design

| Message type | Sender |
|---|---|
| Verification, login, account recovery, security notifications | Zertainity <noreply@zertainity.in> |
| Newsletter (opt-in only) | Zertainity Updates <newsletter@zertainity.in> |
| Monitored support / reply-to | support@zertainity.in, only after inbound routing has been verified |

Existing Cloudflare DNS includes a Resend DKIM record and SES/Resend-style send.zertainity.in MX/TXT records, as well as MX records for existing Cloudflare Email Routing. These records show preparation, not confirmed delivery or credential availability. Preserve all existing records and inbound routing. Inspect the existing Resend account and verify domain status and aligned SPF, DKIM and DMARC on actual messages before applying changes. Do not overwrite an existing SPF policy, create multiple SPF records at a hostname, change inbound MX, or enable paid features.

### Supabase authentication

The repository already contains six core email templates plus seven security notification templates under supabase/templates/auth, and a Resend-backed admin notification and gated template test function. The production Supabase dashboard was inspected read-only: custom SMTP is enabled, sender display name is Zertainity, host is smtp.resend.com and port is 465. The sender address was masked and no live message was sent; existing code uses noreply@zertainity.in. The hosted Supabase project is separate from local config.toml. Confirm custom SMTP configuration in the isolated staging project with a narrowly scoped sending credential via the secure dashboard/secrets flow. Use the existing sender name and address. Set an appropriate provider rate limit, disable click tracking for auth links, test only synthetic mailboxes and verify SPF/DKIM/DMARC in received message headers. Verify the password reset and OTP links/codes retain their correct individual provider semantics and never put credentials in logs. The standard Supabase SMTP service is not suitable for arbitrary production recipients.

Docs: https://supabase.com/docs/guides/auth/auth-smtp

### Firebase authentication

The staging Admin SDK smoke already passed for native JWT acceptance, password change and revocation. Actual provider-driven recovery/verification email delivery and code completion still require verification. Use the official Firebase Auth Templates custom-domain flow if compatible with existing DNS; Firebase provides the exact records. For full branded custom HTML, Firebase Admin can generate genuine verification/recovery action links and send them through an approved provider; never generate fake reset links, expose Admin credentials or route Supabase tokens into Firebase. Firebase own action handler verifies each action code and enforces allowed redirect URLs. Configure the custom domain only after verifying required DNS and preserving existing MX/SPF.

Docs: https://firebase.google.com/docs/auth/email-custom-domain ; https://firebase.google.com/docs/auth/admin/email-action-links

### WorkOS authentication

Sandbox provider list currently has no custom provider. WorkOS supports a custom Resend provider, but its current setup documentation explicitly requires a **Full access** Resend API key for domain enumeration and sending. Do not share the existing production team key, and do not assume a sending-only key will work. Use an independently isolated sending account/team with approved scope, or a supported mail provider with appropriately limited permissions. Only one WorkOS email provider is active at a time; retain the default until a staging cutover can be tested and preserve rollback. Use a verified sender and monitored reply-to, then verify a synthetic message's delivery and authentication headers. WorkOS branded hosted custom domains can be paid; do not purchase one. Do not replace hosted authentication email delivery with custom event code before a durable idempotent, signed-event receiver is implemented and tested.

Docs: https://workos.com/docs/authkit/custom-email-providers

## Newsletter (separate consent and sending path)

The newsletter HTML in this folder is a draft for Resend Broadcasts, not a deployed sender or a subscription endpoint. Authentication never subscribes users to marketing. Use a dedicated newsletter segment or topic, only after explicit consent and verification/double opt-in. Record the consent source and version, timestamps, confirmation, and withdrawal. Server-side signup must have independent rate limits, abuse controls, unique single-use confirmation, generic responses and no plaintext confirmation tokens in logs. Do not import all auth users as subscribers. Provide a working unsubscribe and suppression path, honor bounces/complaints, and avoid public provider API credentials. Use test recipients only until the owner approves a real broadcast. Resend's one-click unsubscribe is included in Broadcasts when the provided placeholder is used. Disable link tracking for security mail; keep newsletter click/open tracking off unless separately consented.

Send newsletters through a dedicated campaign/marketing path rather than the existing privileged transactional notification endpoint. Prefer separate sending reputation/subdomain at larger volume if acceptable. Start with existing verified apex domain for the two requested @zertainity.in addresses. Free quota is finite; review before enabling any paid plan, automations or mass mail.

Docs: https://resend.com/guides/email/send-newsletter-from-your-own-domain ; https://resend.com/docs/api-reference/broadcasts/create-broadcast

No DNS records, production provider settings, live subscriptions or email broadcasts were changed by this PR. 

## Phase 12: branding and linked account email controls (2026-12-28)

The Google OAuth branding was verified by the project owner. The WorkOS staging Google connection was independently re-read as valid with its custom OAuth client; a real Google account chooser reached through WorkOS displayed Zertainity, the purple logo, support address zertainity@gmail.com, and the privacy and terms links. No new session was observed after the branding change. This verifies the chooser, not a completed OAuth callback or a new access token. Production was not changed in this phase. The earlier Cloud Console 403 above is historical.

The staging-only `firebase-account-actions.ts` adapter adds authenticated, canonical-linked account settings actions for native Firebase verification and password recovery. It restricts the project, refreshes the same user, uses the provider's existing action handler, suppresses redundant verification for verified accounts, rejects social-only password recovery and does not expose tokens or provider error details. It does not accept a redirect URL or target email from the caller. Six synthetic regression tests passed, along with the 17 existing policy checks. The CI typecheck and existing test glob include this module. Before exposure, connect the official SDK to the isolated project, require trusted canonical identity resolution and enforce server-side per-subject/IP rate limits. Public unauthenticated recovery is not implemented here. Live delivery, action-code completion, password changes, session revocation and cross-account isolation remain explicit rollout gates. No email sent, provider configuration changed, or real user created.


## Phase 28: actual sender domain and expired preview cleanup (2026-12-30 IST)

The owner supplied screenshots of a genuine staging AuthKit verification email with the Zertainity logo and display name but a WorkOS sender address. Do not confuse the displayed name or Reply-To with an authenticated From address. The existing application convention remains `Zertainity <noreply@zertainity.in>` for transactional authentication mail and `Zertainity Updates <newsletter@zertainity.in>` for confirmed opt-in newsletters; retain the existing address rather than silently changing templates or sender configuration. Use `support@zertainity.in` as Reply-To only after confirming it routes to a monitored mailbox.

Read-only verification on 2026-12-30:
- WorkOS staging has zero custom email providers; verification, reset, invitations and Magic Auth email delivery toggles remain enabled. Native WorkOS custom domains are a paid production feature ($99/mo listed), not a free staging upgrade.
- WorkOS supports external providers without purchasing its native domain feature. The Resend integration explicitly requires a Full Access key for domain enumeration, not a restricted sending-only key. Do not provide the existing account-wide key. A dedicated isolated sending account with an appropriately approved scope, or a supported provider with limited permissions, is required for staging integration. WorkOS Cloudflare integration requires Email Sending Read/Edit; do not share a global Cloudflare token.
- Cloudflare apex mail DNS has three inbound MX records, one SPF record, DMARC policy `p=none`, Cloudflare DKIM and Resend DKIM. DNS alone does not prove provider verification or DMARC alignment. Cloudflare Email Sending lists no onboarded sending subdomains for this zone; account recipient mode is verified-only. The free Cloudflare service is therefore suitable only for verified-recipient tests after suitable onboarding, not public user authentication, and is not a bulk marketing solution. No DNS changes, onboarding, new tokens, billing or live email were made.
- Resend advertises 3,000 transactional emails/month and 100/day on the free tier. Maintain a separate auth and opt-in newsletter budget; preserve existing MX/SPF, never widen DMARC enforcement until alignment reports are reviewed, and check provider limits before activating real mail. Use provider-scoped sending-only credentials for app-owned delivery. Do not disable default WorkOS mail or build an ad hoc OTP generator to bypass provider auth.
- Staging delivery gate: use a controlled recipient, one test per provider/message category, preserve native action codes and expiry, inspect receiver-trusted Authentication-Results for DMARC pass and aligned SPF or DKIM, exact branded From, monitored reply-to, expected HTTPS action link, and verify recovery/verification completion and isolation. Never record OTPs, action links, raw headers containing personal data or credentials in the PR. Newsletter gate includes proof of double opt-in, unsubscribe, suppression, separate budget and no real broadcast without approval.

References: https://workos.com/docs/custom-domains/email ; https://workos.com/pricing ; https://workos.com/docs/authkit/custom-email-providers ; https://developers.cloudflare.com/email-service/ ; https://resend.com/docs/dashboard/api-keys/permissions ; https://resend.com/pricing

The one-off Vercel preview from Phase 27 returned HTTP 200 initially, but the browser session ended before completing the WorkOS OAuth exchange. After expiry the exact start route returned HTTP 410 with `{"closed":true}`, clearing its verifier cookie. The preview deployment remains a preview only (target null, alias list empty); it was not promoted or deleted. The WorkOS synthetic account had no sessions, was deleted and independently returned NOT_FOUND; the temporary callback was removed and the sole original default callback restored. Magic Auth was restored to false; password remains enabled and MFA Optional. Real WorkOS JWT acceptance is still unverified. No production configuration changed. PR remains draft.
