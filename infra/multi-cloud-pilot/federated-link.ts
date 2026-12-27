// Server-only staged linking foundation. No HTTP endpoint, credentials or live
// session issuance. Official SDK clients are injected by trusted backend code.
const FIREBASE_PROJECT = "zertainity-staging";
const FIREBASE_ISSUER = "https://securetoken.google.com/" + FIREBASE_PROJECT;
const WORKOS_ISSUER = "https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M";
const SUPABASE_ISSUER = "https://ukkqhhwsshbathamszbi.supabase.co/auth/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE = /^[a-f0-9]{64}$/;
const MAX_AGE = 5 * 60_000;
type Provider = "firebase" | "workos";
type Claims = Record<string, unknown>;
function record(value: unknown): Claims | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Claims : null;
}

type FirebaseVerifier = {
  // Bind to Firebase Admin Auth initialized for zertainity-staging.
  // The second parameter MUST be true (revocation and disabled-user checking).
  verifyIdToken: (token: string, checkRevoked: true) => Promise<Claims>;
};
export type ExternalProof = { provider: Provider; issuer: string; subject: string; authenticatedAtMs: number };
function recent(time: number, now: number): boolean {
  return Number.isFinite(time) && Number.isFinite(now) && time <= now && now - time <= MAX_AGE;
}

export async function verifyFreshFirebase(
  admin: FirebaseVerifier, token: string, now: number,
): Promise<ExternalProof | null> {
  if (!token || token.length > 16_384 || !Number.isFinite(now)) return null;
  try {
    const claims = await admin.verifyIdToken(token, true);
    const firebase = record(claims.firebase);
    if (claims.iss !== FIREBASE_ISSUER || claims.aud !== FIREBASE_PROJECT ||
      typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 128 ||
      claims.uid !== claims.sub || claims.email_verified !== true ||
      typeof claims.auth_time !== "number" || !recent(claims.auth_time * 1000, now) ||
      typeof claims.iat !== "number" || !Number.isFinite(claims.iat) || claims.iat * 1000 > now ||
      typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp * 1000 <= now ||
      claims.iat < claims.auth_time || claims.exp <= claims.iat ||
      !firebase || firebase.tenant != null ||
      (firebase.sign_in_provider !== "password" && firebase.sign_in_provider !== "google.com")) return null;
    return { provider:"firebase", issuer:FIREBASE_ISSUER, subject:claims.sub, authenticatedAtMs:claims.auth_time * 1000 };
  } catch {
    return null;
  }
}

type SupabaseVerifier = {
  // Official staging supabase.auth.getClaims(token) validates the signature.
  getClaims: (token: string) => Promise<{ data: { claims: Claims } | null; error: unknown }>;
  // getUser(token) checks the account against the Auth server.
  getUser: (token: string) => Promise<{ data: { user: unknown }; error: unknown }>;
  // Backend-only query: match exact auth.sessions.id AND user_id; check current
  // account status and privileged roles. No public RPC or user-provided data.
  lookupSession: (sessionId: string, userId: string) => Promise<{
    active: boolean; privileged: boolean; createdAtMs: number;
  } | null>;
};
export type LegacyProof = { canonicalId: string; issuer: string; sessionId: string; authenticatedAtMs: number };
export async function verifyFreshSupabase(
  auth: SupabaseVerifier, token: string, now: number,
): Promise<LegacyProof | null> {
  if (!token || token.length > 16_384 || !Number.isFinite(now)) return null;
  try {
    const verified = await auth.getClaims(token);
    const c = verified.data?.claims;
    if (verified.error || !c || c.iss !== SUPABASE_ISSUER || c.aud !== "authenticated" ||
      c.role !== "authenticated" || c.is_anonymous !== false ||
      typeof c.sub !== "string" || !UUID.test(c.sub) ||
      typeof c.session_id !== "string" || !UUID.test(c.session_id) ||
      typeof c.exp !== "number" || !Number.isFinite(c.exp) || c.exp * 1000 <= now) return null;
    const response = await auth.getUser(token);
    const user = record(response.data.user);
    if (response.error || !user || user.id !== c.sub || user.is_anonymous !== false ||
      user.role !== "authenticated" || typeof user.email_confirmed_at !== "string" ||
      !Number.isFinite(Date.parse(user.email_confirmed_at))) return null;
    if (user.banned_until != null && (typeof user.banned_until !== "string" ||
      !Number.isFinite(Date.parse(user.banned_until)) || Date.parse(user.banned_until) > now)) return null;
    const session = await auth.lookupSession(c.session_id, c.sub);
    if (!session || session.active !== true || session.privileged !== false || !recent(session.createdAtMs, now)) return null;
    return { canonicalId:c.sub, issuer:SUPABASE_ISSUER, sessionId:c.session_id, authenticatedAtMs:session.createdAtMs };
  } catch {
    return null;
  }
}

export type LinkChallenge = {
  provider: Provider; canonicalId: string; sessionId: string;
  startedAtMs: number; expiresAtMs: number;
};
type LinkInput = { state: string; browserBinding: string; legacyToken: string; externalTokenOrCode: string };
type LinkDependencies = {
  // Must atomically consume a server-created challenge for the exact browser
  // binding AND state, even if the subsequent proof fails. Never trust a
  // challenge, binding, expected provider or UUID received in the request body.
  consumeChallenge: (state: string, browserBinding: string) => Promise<LinkChallenge | null>;
  verifyLegacy: (token: string, now: number) => Promise<LegacyProof | null>;
  // Firebase uses verifyFreshFirebase; WorkOS must perform its own one-time
  // state-bound PKCE authorization code exchange AND verified fresh login.
  // An arbitrary WorkOS bearer token does not satisfy this adapter.
  verifyExternal: (provider: Provider, tokenOrCode: string, now: number) => Promise<ExternalProof | null>;
  // Atomic DB invocation under restricted non-login role, with exact preapproval.
  writeApprovedLink: (link: {provider:Provider; issuer:string; subject:string; canonicalId:string}) => Promise<boolean>;
};

export async function completeStagingLink(input: LinkInput, deps: LinkDependencies, now: number): Promise<"linked"|"denied"> {
  if (!STATE.test(input.state) || !STATE.test(input.browserBinding) ||
    !input.legacyToken || input.legacyToken.length > 16_384 ||
    !input.externalTokenOrCode || input.externalTokenOrCode.length > 16_384 || !Number.isFinite(now)) return "denied";
  try {
    const c = await deps.consumeChallenge(input.state,input.browserBinding);
    if (!c || (c.provider !== "firebase" && c.provider !== "workos") ||
      !UUID.test(c.canonicalId) || !UUID.test(c.sessionId) ||
      !recent(c.startedAtMs, now) || !Number.isFinite(c.expiresAtMs) ||
      c.expiresAtMs <= now || c.expiresAtMs > c.startedAtMs + MAX_AGE) return "denied";
    const legacy = await deps.verifyLegacy(input.legacyToken,now);
    if (!legacy || legacy.issuer !== SUPABASE_ISSUER || legacy.canonicalId !== c.canonicalId ||
      legacy.sessionId !== c.sessionId || !recent(legacy.authenticatedAtMs,now)) return "denied";
    const external = await deps.verifyExternal(c.provider,input.externalTokenOrCode,now);
    const issuer = c.provider === "firebase" ? FIREBASE_ISSUER : WORKOS_ISSUER;
    if (!external || external.provider !== c.provider || external.issuer !== issuer ||
      !recent(external.authenticatedAtMs,now) ||
      // Firebase auth_time is second-granular; permit only the start second.
      external.authenticatedAtMs < Math.floor(c.startedAtMs/1000)*1000 ||
      !external.subject.trim() || external.subject.length > 128 ||
      (c.provider === "workos" && !/^user_[A-Za-z0-9]{1,120}$/.test(external.subject))) return "denied";
    return await deps.writeApprovedLink({
      provider:c.provider,issuer,subject:external.subject,canonicalId:legacy.canonicalId,
    }) === true ? "linked" : "denied";
  } catch {
    return "denied";
  }
}
