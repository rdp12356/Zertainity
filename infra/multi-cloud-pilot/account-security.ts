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

type FirebaseUser = { uid: string; email: string | null; providerData: readonly { providerId: string }[] };
type FirebaseAdapter = {
  currentUser: () => FirebaseUser | null;
  // Adapt these methods to the official SDK with EmailAuthProvider.credential()
  // and reauthenticateWithCredential()/updatePassword(). No admin password API.
  reauthenticate: (user: FirebaseUser, email: string, currentPassword: string) => Promise<{ user: FirebaseUser }>;
  updatePassword: (user: FirebaseUser, newPassword: string) => Promise<void>;
};

export async function changeFirebasePassword(
  auth: FirebaseAdapter, subject: string, currentPassword: string, next: string, confirmation: string,
): Promise<boolean> {
  if (typeof subject !== "string" || !subject.trim() || typeof currentPassword !== "string" ||
    !currentPassword || typeof next !== "string" || next.length < 12 ||
    next !== confirmation || next === currentPassword) return false;
  try {
    const user = auth.currentUser();
    if (!user || user.uid !== subject || !user.email || !user.providerData.some(p => p.providerId === "password")) return false;
    const result = await auth.reauthenticate(user, user.email, currentPassword);
    const active = auth.currentUser();
    // A provider or account switch during a challenge must not change a different account.
    if (result.user.uid !== subject || !active || active.uid !== subject || active !== user) return false;
    await auth.updatePassword(user, next);
    return true;
  } catch {
    return false;
  }
}

