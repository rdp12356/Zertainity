import type { AuthProvider } from "./routing.ts";

// Only a cryptographic verifier with pinned issuer, signature, audience and token
// lifetime checks may implement this interface. This module does not decode JWTs.
export type VerifiedIdentity = {
  issuer: string;
  audience: string;
  subject: string;
  expiresAtMs: number;
};
export type Trust = { issuer: string; audience: string };
export type IdentityLink = {
  canonicalId: string;
  status: "active" | "disabled";
  privileged: boolean;
};
export type Dependencies = {
  verify: (provider: AuthProvider, token: string, trust: Trust) => Promise<VerifiedIdentity | null>;
  // Exact issuer+subject lookup, no email matching. Account status and privilege
  // must be read from the authoritative database on every resolution.
  lookup: (provider: AuthProvider, issuer: string, subject: string) => Promise<readonly IdentityLink[]>;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function resolveCanonicalIdentity(
  provider: AuthProvider, token: string, trusted: Partial<Record<AuthProvider, Trust>>,
  dependencies: Dependencies, now: number,
): Promise<string | null> {
  if (!["supabase", "firebase", "workos"].includes(provider) || !trusted ||
    typeof token !== "string") return null;
  const trust = trusted[provider];
  if (!trust || typeof trust.issuer !== "string" || !trust.issuer.trim() || typeof trust.audience !== "string" || !trust.audience.trim() || !token || token.length > 16_384 ||
    !Number.isFinite(now)) return null;
  try {
    const verified = await dependencies.verify(provider, token, trust);
    if (!verified || verified.issuer !== trust.issuer || verified.audience !== trust.audience ||
      typeof verified.subject !== "string" || !verified.subject.trim() || verified.subject.length > 256 ||
      !Number.isFinite(verified.expiresAtMs) || verified.expiresAtMs <= now) return null;
    const mappings = await dependencies.lookup(provider, verified.issuer, verified.subject);
    // Ambiguous results and unlinked identities fail closed. No role assignment.
    if (mappings.length !== 1) return null;
    const mapping = mappings[0];
    if (!mapping || typeof mapping.canonicalId !== "string" || !UUID.test(mapping.canonicalId) || mapping.status !== "active" ||
      typeof mapping.privileged !== "boolean" || (mapping.privileged && provider !== "supabase")) return null;
    return mapping.canonicalId;
  } catch {
    return null;
  }
}

