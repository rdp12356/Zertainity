import type { AuthProvider } from "./routing.ts";

// Staging contracts only; the caller must already resolve the canonical account
// and its linked identities from the trusted backend, not browser parameters.
export type Identity = { provider: AuthProvider; subject: string; passwordEnabled: boolean };
export type SecurityIntent = "change-password" | "recover-password" | "verify-email" | "manage-mfa" | "manage-sessions";
export type SecurityRoute = "supabase-native" | "firebase-native" | "workos-hosted" | "external-identity-provider" | "unavailable";

export function accountSecurityRoute(
  provider: AuthProvider, intent: SecurityIntent, links: readonly Identity[], privileged: boolean,
): SecurityRoute {
  if (!["supabase", "firebase", "workos"].includes(provider) ||
    !["change-password", "recover-password", "verify-email", "manage-mfa", "manage-sessions"].includes(intent) ||
    typeof privileged !== "boolean" || !Array.isArray(links) ||
    links.some(link => !link || !["supabase", "firebase", "workos"].includes(link.provider) ||
      typeof link.subject !== "string" || !link.subject.trim() ||
      typeof link.passwordEnabled !== "boolean")) return "unavailable";
  const matches = links.filter(link => link.provider === provider);
  if (matches.length !== 1 || !matches[0].subject || (privileged && provider !== "supabase")) return "unavailable";
  if ((intent === "change-password" || intent === "recover-password") && !matches[0].passwordEnabled)
    return "external-identity-provider";
  // No operation is allowed to silently use a different provider.
  if (provider === "supabase") return "supabase-native";
  if (provider === "firebase") return "firebase-native";
  if (provider === "workos") return "workos-hosted";
  return "unavailable";
}

type FirebaseUser = {
  uid: string; email: string | null; emailVerified: boolean;
  providerData: readonly { providerId: string }[];
};
type FirebaseAdapter = {
  projectId: string;
  currentUser: () => FirebaseUser | null;
  reload: (user: FirebaseUser) => Promise<void>;
  // This callback must obtain a fresh, server-verified exact canonical-link
  // authorization for the current native session and provider subject.
  authorizeCurrentLink: (subject: string) => Promise<boolean>;
  // This callback must reserve an authenticated subject+ingress rate budget.
  reserveAttempt: (subject: string) => Promise<boolean>;
  // Native client SDK only. Passwords never leave the Firebase SDK boundary.
  reauthenticate: (user: FirebaseUser, email: string, currentPassword: string) => Promise<{ user: FirebaseUser }>;
  updatePassword: (user: FirebaseUser, newPassword: string) => Promise<void>;
};
export type FirebasePasswordChangeResult = "changed" | "denied" | "indeterminate";

export async function changeFirebasePassword(
  auth: FirebaseAdapter, subject: string, currentPassword: string, next: string, confirmation: string,
): Promise<FirebasePasswordChangeResult> {
  if (typeof subject !== "string" || !subject.trim() || subject.length > 128 ||
    typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 4096 ||
    typeof next !== "string" || next.length < 12 || next.length > 4096 ||
    next !== confirmation || next === currentPassword) return "denied";
  // Denial is definitive only before the provider mutation has begun.
  let mutating = false;
  try {
    if (auth.projectId !== "zertainity-staging") return "denied";
    const user = auth.currentUser();
    if (!user || user.uid !== subject) return "denied";
    await auth.reload(user);
    const email = user.email;
    const same = () => auth.projectId === "zertainity-staging" &&
      auth.currentUser() === user && user.uid === subject &&
      typeof email === "string" && !!email.trim() && user.email === email &&
      user.emailVerified === true && Array.isArray(user.providerData) &&
      user.providerData.some(p => p?.providerId === "password");
    if (!same() || !email || await auth.authorizeCurrentLink(subject) !== true ||
        !same() || await auth.reserveAttempt(subject) !== true || !same()) return "denied";
    const result = await auth.reauthenticate(user, email, currentPassword);
    if (result.user !== user || !same()) return "denied";
    // Revalidate after the challenge; a disconnect/rate or session change
    // must not authorize password changes on a different linked identity.
    if (await auth.authorizeCurrentLink(subject) !== true || !same()) return "denied";
    mutating = true;
    await auth.updatePassword(user, next);
    // Do not claim a failed mutation or auto-retry after ambiguous responses.
    return "changed";
  } catch {
    return mutating ? "indeterminate" : "denied";
  }
}
