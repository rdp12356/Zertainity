// Staging policy only. Inputs MUST originate from trusted server-side adapters.
// Never expose these functions as an HTTP endpoint or use them to authorize access.
export type AuthProvider = "supabase" | "firebase" | "workos";
export type Database = "supabase" | "neon" | "mongodb";
export type Health = {
  state: "healthy" | "degraded" | "down" | "quota-exhausted";
  observedAtMs: number;
  latencyMs: number;
  quotaUsedRatio: number;
};
export type HealthMap<T extends string> = Partial<Record<T, Health>>;
const MAX_HEALTH_AGE = 60_000;
const MAX_REPLICA_LAG = 5_000;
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
  // Public entry is never an account lookup or an implicit cross-provider retry.
  // New account creation is separately gated; no fallback to another signup issuer.
  let candidates: readonly AuthProvider[];
  if (context.kind === "public-entry") {
    candidates = [context.purpose === "existing" ? "supabase"
      : context.purpose === "student-signup" ? "firebase" : "workos"];
  } else {
    // Owners/admins retain the existing Supabase security controls in the pilot.
    candidates = context.privileged ? (context.linkedProviders.includes("supabase") ? ["supabase"] : []) : context.linkedProviders;
  }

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

export type Workload = "core-read" | "core-write" | "authorization" |
  "public-catalog-read" | "document-read" | "document-write";
export type ReplicaStatus = { replayLagMs: number; observedAtMs: number; verified: boolean };
export type DataRoute = { database: Database; mode: "read" | "write" } |
  { database: null; mode: "unavailable" };

// Only a fixed, audited public-data query can opt into the replica path.
// This is NOT a general query router. MongoDB owns its designated documents only.
export function chooseDatabase(
  workload: Workload,
  health: HealthMap<Database>,
  options: { neonEnabled: boolean; mongoEnabled: boolean; replica?: ReplicaStatus },
  now: number,
): DataRoute {
  const down: DataRoute = { database: null, mode: "unavailable" };
  if (workload === "document-read" || workload === "document-write") {
    return options.mongoEnabled && available(health.mongodb, now)
      ? { database: "mongodb", mode: workload === "document-write" ? "write" : "read" } : down;
  }
  const primary = health.supabase;
  if (workload === "public-catalog-read") {
    const r = options.replica;
    const replica = health.neon;
    const eligible = options.neonEnabled && r?.verified === true &&
      Number.isFinite(r.replayLagMs) && r.replayLagMs >= 0 && r.replayLagMs <= MAX_REPLICA_LAG &&
      Number.isFinite(r.observedAtMs) && now >= r.observedAtMs &&
      now - r.observedAtMs <= MAX_HEALTH_AGE && available(replica, now);
    if (eligible && available(replica, now) &&
      (!available(primary, now) || score(replica) < score(primary))) {
      return { database: "neon", mode: "read" };
    }
  }
  // Never fail over private reads, authorization decisions, or writes automatically.
  return available(primary, now)
    ? { database: "supabase", mode: workload === "core-write" ? "write" : "read" } : down;
}
