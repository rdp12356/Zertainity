// Staging policy only. Inputs MUST originate from trusted server-side adapters.
// Never expose these functions as an HTTP endpoint or use them to authorize access.
export type AuthProvider = "supabase" | "firebase" | "workos";
export type Health = {
  state: "healthy" | "degraded" | "down" | "quota-exhausted";
  observedAtMs: number;
  latencyMs: number;
  quotaUsedRatio: number;
};
export type HealthMap<T extends string> = Partial<Record<T, Health>>;
const MAX_HEALTH_AGE = 60_000;
const PROVIDERS: readonly AuthProvider[] = ["supabase", "firebase", "workos"];

function available(health: Health | undefined, now: number): health is Health {
  return !!health && Number.isFinite(now) &&
    Number.isFinite(health.observedAtMs) && now >= health.observedAtMs &&
    now - health.observedAtMs <= MAX_HEALTH_AGE &&
    (health.state === "healthy" || health.state === "degraded") &&
    Number.isFinite(health.latencyMs) && health.latencyMs >= 0 &&
    Number.isFinite(health.quotaUsedRatio) && health.quotaUsedRatio >= 0 &&
    health.quotaUsedRatio < 1;
}

function score(h: Health): number {
  return h.latencyMs + 500 * h.quotaUsedRatio + (h.state === "degraded" ? 1_000 : 0);
}

export type SignInContext =
  | { kind: "public-entry"; purpose: "existing" | "student-signup" | "institution" }
  | { kind: "linked-recovery"; linkedProviders: readonly AuthProvider[]; privileged: boolean };

export function chooseAuthProvider(
  context: SignInContext, health: HealthMap<AuthProvider>,
  enabled: readonly AuthProvider[], now: number,
): AuthProvider | null {
  // Runtime guards matter even with TypeScript: server adapters deserialize JSON.
  if (!context || !health || !Array.isArray(enabled) ||
    enabled.some(provider => !PROVIDERS.includes(provider))) return null;
  // Public entry is never an account lookup or an implicit cross-provider retry.
  // New account creation is separately gated; no fallback to another signup issuer.
  let candidates: readonly AuthProvider[];
  if (context.kind === "public-entry") {
    if (context.purpose === "existing") candidates = ["supabase"];
    else if (context.purpose === "student-signup") candidates = ["firebase"];
    else if (context.purpose === "institution") candidates = ["workos"];
    else return null;
  } else if (context.kind === "linked-recovery") {
    if (typeof context.privileged !== "boolean" || !Array.isArray(context.linkedProviders) ||
      context.linkedProviders.some(provider => !PROVIDERS.includes(provider)) ||
      new Set(context.linkedProviders).size !== context.linkedProviders.length) return null;
    // Owners/admins retain the existing Supabase security controls in the pilot.
    candidates = context.privileged ? (context.linkedProviders.includes("supabase") ? ["supabase"] : []) : context.linkedProviders;
  } else return null;

  return PROVIDERS.filter(provider => candidates.includes(provider) && enabled.includes(provider))
    .flatMap(provider => {
      const sample = health[provider];
      return available(sample, now) ? [{ provider, score: score(sample) }] : [];
    }).sort((a, b) => a.score - b.score)[0]?.provider ?? null;
}

export type AuthFailure = "provider-unavailable" | "bad-credentials" | "mfa-required" |
  "account-disabled" | "unauthorized" | "user-cancelled" | "unknown";

// Even an unavailable provider requires explicit user action to begin another login.
// Never replay credentials, MFA codes, OAuth state, or sessions across providers.
export function mayOfferLinkedRecovery(failure: AuthFailure): boolean {
  return failure === "provider-unavailable";
}



// Suggestions only. Begin a new provider-owned authentication ceremony after an
// explicit user choice. Never use this result to issue a session or replay a secret.
// The linked list and privilege flag must come from the authoritative registry.
export function suggestLinkedRecovery(
  context: Extract<SignInContext, {kind: "linked-recovery"}>,
  failedProvider: AuthProvider,
  failure: AuthFailure,
  health: HealthMap<AuthProvider>,
  enabled: readonly AuthProvider[],
  now: number,
): AuthProvider | null {
  if (!context || context.kind !== "linked-recovery" ||
    context.privileged !== false || !Array.isArray(context.linkedProviders) ||
    !PROVIDERS.includes(failedProvider) || !context.linkedProviders.includes(failedProvider) ||
    !mayOfferLinkedRecovery(failure) || !Array.isArray(enabled)) return null;
  // Validate the original context as well: filtering must not hide invalid data.
  if (context.linkedProviders.some(p => !PROVIDERS.includes(p)) ||
    new Set(context.linkedProviders).size !== context.linkedProviders.length) return null;
  return chooseAuthProvider({...context, linkedProviders: context.linkedProviders.filter(p => p !== failedProvider)},
    health, enabled.filter(p => p !== failedProvider), now);
}
