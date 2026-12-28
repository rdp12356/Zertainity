// Staging-only adapter contracts. No credentials, SDK initialization, public
// endpoint, or custom action-link redirects. Bind these functions to the
// official Firebase client SDK, using the isolated Auth instance only.
const STAGING_PROJECT = "zertainity-staging";

export type FirebaseAccount = {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  providerData: readonly { providerId: string }[];
};
export type FirebaseAccountActions = {
  projectId: string;
  currentUser: () => FirebaseAccount | null;
  // Implement using reload(user), sendEmailVerification(user), and
  // sendPasswordResetEmail(auth, email), respectively. Use the provider's
  // configured templates and action handler, not a caller-supplied URL.
  reload: (user: FirebaseAccount) => Promise<void>;
  sendEmailVerification: (user: FirebaseAccount) => Promise<void>;
  sendPasswordResetEmail: (email: string) => Promise<void>;
};
type Intent = "verify-email" | "recover-password";
type Result = "requested" | "unavailable";

// Only an already authenticated, canonical-linked account may use this
// settings action. subject comes from the trusted identity resolver. The
// caller must rate-limit requests by authenticated subject and IP before
// calling this adapter. This is NOT an unauthenticated account lookup.
export async function requestFirebaseAccountEmail(
  auth: FirebaseAccountActions, subject: string, intent: Intent,
): Promise<Result> {
  if (typeof subject !== "string" || !subject.trim() || subject.length > 128 ||
      (intent !== "verify-email" && intent !== "recover-password")) return "unavailable";
  try {
    if (auth.projectId !== STAGING_PROJECT) return "unavailable";
    const user = auth.currentUser();
    if (!user || user.uid !== subject) return "unavailable";
    await auth.reload(user);
    if (auth.currentUser() !== user || user.uid !== subject ||
        typeof user.email !== "string" || !user.email.trim() ||
        typeof user.emailVerified !== "boolean" || !Array.isArray(user.providerData)) return "unavailable";

    if (intent === "verify-email") {
      // Already verified: same acknowledgement, no duplicate email.
      if (!user.emailVerified) await auth.sendEmailVerification(user);
    } else {
      // Social-only accounts recover their credentials at their own IdP.
      if (!user.providerData.some(p => p?.providerId === "password")) return "unavailable";
      await auth.sendPasswordResetEmail(user.email);
    }
    // No raw provider errors, email address, action code or token returned.
    return "requested";
  } catch {
    return "unavailable";
  }
}
