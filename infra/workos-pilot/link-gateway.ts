// Server-side staging core only; never import this module into the browser.
// The caller MUST validate a browser-bound state/PKCE flow and obtain a fresh
// legacy sign-in before invoking this function. No HTTP route is exposed here.
const STAGING_CLIENT = "client_01MASPQZ98FNZNXQ5S989QH13M";
const STAGING_PROJECT = "ukkqhhwsshbathamszbi";
const SUBJECT = /^user_[A-Za-z0-9]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Config = { workosClientId: string; supabaseProjectRef: string; supabasePublishableKey: string };
type Proofs = { code: string; verifier: string; legacyAccessToken: string };
type Link = { clientId: string; workosSubject: string; legacyUserId: string };
// Must call the restricted SQL function using parameterized SQL, never service_role.
export type LinkWriter = (link: Link) => Promise<boolean>;
export type LinkResult = "linked" | "denied" | "unavailable";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export async function linkVerifiedAccounts(
  config: Config, proofs: Proofs, writeLink: LinkWriter, upstream: typeof fetch = fetch,
): Promise<LinkResult> {
  // Hard pin the pilot to the dedicated staging environments.
  if (config.workosClientId !== STAGING_CLIENT || config.supabaseProjectRef !== STAGING_PROJECT ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.supabasePublishableKey)) return "unavailable";
  if (typeof proofs.code !== "string" || !proofs.code || proofs.code.length > 1024 ||
      typeof proofs.verifier !== "string" || !/^[a-f0-9]{64}$/.test(proofs.verifier) ||
      typeof proofs.legacyAccessToken !== "string" ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(proofs.legacyAccessToken) ||
      proofs.legacyAccessToken.length > 8192) return "denied";
  try {
    // Validate the staging legacy session with its own Auth server. Do not decode
    // unverified claims or accept a caller-provided UUID, email, role, or URL.
    const legacy = await upstream(`https://${STAGING_PROJECT}.supabase.co/auth/v1/user`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { apikey: config.supabasePublishableKey, Authorization: `Bearer ${proofs.legacyAccessToken}`, Accept: "application/json" },
    });
    if (!legacy.ok) return legacy.status >= 500 || legacy.status === 429 ? "unavailable" : "denied";
    const account = record(await legacy.json());
    if (!account || typeof account.id !== "string" || !UUID.test(account.id) ||
        account.role !== "authenticated" || account.is_anonymous !== false ||
        typeof account.email_confirmed_at !== "string" || !Number.isFinite(Date.parse(account.email_confirmed_at)) ||
        (account.banned_until != null && (typeof account.banned_until !== "string" ||
          !Number.isFinite(Date.parse(account.banned_until)) || Date.parse(account.banned_until) > Date.now()))) return "denied";
    // Exchange the one-time code directly with WorkOS, bound to our public
    // staging client and PKCE verifier; arbitrary WorkOS access tokens are not accepted.
    const auth = await upstream("https://api.workos.com/user_management/authenticate", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: STAGING_CLIENT, grant_type: "authorization_code",
        code: proofs.code, code_verifier: proofs.verifier }),
    });
    if (!auth.ok) return auth.status >= 500 || auth.status === 429 ? "unavailable" : "denied";
    const result = record(await auth.json());
    const user = record(result?.user);
    if (!result || !user || result.impersonator != null ||
        typeof user.id !== "string" || !SUBJECT.test(user.id) || user.email_verified !== true ||
        typeof result.access_token !== "string" || !result.access_token) return "denied";
    // No tokens, addresses, names, or app roles are passed to storage or returned.
    return await writeLink({ clientId: STAGING_CLIENT, workosSubject: user.id, legacyUserId: account.id }) === true
      ? "linked" : "denied";
  } catch {
    // Upstream and database failures are fail-closed, without logging secrets.
    return "unavailable";
  }
}
