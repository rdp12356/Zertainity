// Staging-only, server-side composition. No HTTP route or runtime credentials.
// The store and its restricted DB permissions must be implemented and tested
// before this can be exposed to a browser.
import { verifyFreshFirebase, verifyFreshSupabase } from "./federated-link.ts";

const PROJECT = "zertainity-staging";
const HEX = /^[a-f0-9]{64}$/;
const MAX_AGE = 5 * 60_000;
type FirebaseAdmin = Parameters<typeof verifyFreshFirebase>[0] & {
  app: { options: { projectId?: string } };
  revokeRefreshTokens: (uid: string) => Promise<void>;
};
type SupabaseAuth = Parameters<typeof verifyFreshSupabase>[0];

type IntentBinding = {
  state: string;
  browserBinding: string;
  action: "revoke-all-firebase-sessions";
  canonicalId: string;
  canonicalSessionId: string;
  issuer: string;
  subject: string;
};
type ConsumedIntent = {
  startedAtMs: number;
  expiresAtMs: number;
};

type Dependencies = {
  firebase: FirebaseAdmin;
  supabase: SupabaseAuth;
  // SERVER-OWNED atomic consume: match state + browser binding (hashes),
  // explicit action, canonical account/session and provider issuer/subject.
  // Mint only after explicit consent and fresh proof of both linked identities.
  // Require a currently active, unique, nonprivileged approved link. Reject
  // expired/used intents. No request-supplied approval, subject, or roles.
  // Return issue/expiry timestamps from the stored intent, not user input.
  consumeApprovedIntent: (binding: IntentBinding, now: number) => Promise<ConsumedIntent | null>;
};
type Input = {
  state: string;
  browserBinding: string;
  canonicalToken: string;
  firebaseToken: string;
  confirmation: "all-firebase-sessions";
};
type Result = "revocation-requested" | "denied" | "indeterminate";

// Call only behind exact-origin CSRF protection, trusted HttpOnly binding,
// appropriate rate limits and explicit user confirmation. Revocation is an
// account-wide Firebase operation; do not offer per-device Firebase control.
// A success here is not proof every relying party rejects old access tokens.
export async function revokeLinkedFirebaseSessions(
  input: Input, deps: Dependencies, now: number,
): Promise<Result> {
  if (!input || typeof input.state !== "string" || !HEX.test(input.state) ||
      typeof input.browserBinding !== "string" || !HEX.test(input.browserBinding) ||
      typeof input.canonicalToken !== "string" || !input.canonicalToken || input.canonicalToken.length > 16_384 ||
      typeof input.firebaseToken !== "string" || !input.firebaseToken || input.firebaseToken.length > 16_384 ||
      input.confirmation !== "all-firebase-sessions" || !Number.isFinite(now)) return "denied";
  let mutationStarted = false;
  try {
    if (deps.firebase.app.options.projectId !== PROJECT) return "denied";
    const legacy = await verifyFreshSupabase(deps.supabase, input.canonicalToken, now);
    if (!legacy) return "denied";
    const firebase = await verifyFreshFirebase(deps.firebase, input.firebaseToken, now);
    if (!firebase) return "denied";
    const intent = await deps.consumeApprovedIntent({
      state: input.state, browserBinding: input.browserBinding,
      action: "revoke-all-firebase-sessions",
      canonicalId: legacy.canonicalId, canonicalSessionId: legacy.sessionId,
      issuer: firebase.issuer, subject: firebase.subject,
    }, now);
    if (!intent || !Number.isFinite(intent.startedAtMs) || !Number.isFinite(intent.expiresAtMs) ||
        intent.startedAtMs > now || intent.expiresAtMs <= now ||
        intent.expiresAtMs > intent.startedAtMs + MAX_AGE) return "denied";

    // UID is derived from the verified Firebase token, never a form value.
    // The consumed intent prevents a retry from repeating this mutation.
    // On a network error the provider may have committed; do not retry
    // automatically or claim that other sessions are still valid.
    mutationStarted = true;
    await deps.firebase.revokeRefreshTokens(firebase.subject);
    return "revocation-requested";
  } catch {
    return mutationStarted ? "indeterminate" : "denied";
  }
}
