// Synthetic-only native MFA smoke, in the protected staging preview.
// No service key, application session, user-selected factor, or persisted token.
import { createClient } from "@supabase/supabase-js";
import { beginStagingTotp, verifyStagingTotp, removeStagingTotp } from "../../infra/multi-cloud-pilot/supabase-mfa";
import { isStagingAuthPage, isSyntheticAuthInput, syntheticTotp } from "../../infra/multi-cloud-pilot/staging-auth-page";

const STAGING = "https://ukkqhhwsshbathamszbi.supabase.co";
type Input = { origin: string; expectedHost: string; publishableKey: string; email: string; password: string };
type Outcome = "passed" | "denied" | "failed" | "cleanup-required";

export async function testStagingMfa(input: Input): Promise<Outcome> {
  if (!isStagingAuthPage(input.origin, input.expectedHost, input.publishableKey) ||
      !isSyntheticAuthInput(input.email, input.password)) return "denied";
  const client = createClient(STAGING, input.publishableKey, { auth: {
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
  } });
  let signedIn = false;
  let enrollmentAttempted = false;
  let factorRemoved = false;
  let outcome: Outcome = "failed";
  try {
    const login = await client.auth.signInWithPassword({ email: input.email, password: input.password });
    signedIn = !!login.data.session;
    if (login.error || !signedIn) { outcome = "denied"; throw new Error("Denied"); }
    const current = await client.auth.getUser();
    const user = current.data.user;
    if (current.error || !user || user.email !== input.email || user.id !== login.data.user?.id ||
        user.is_anonymous !== false || !user.email_confirmed_at) { outcome = "denied"; throw new Error("Denied"); }
    const status = await client.rpc("zertainity_staging_auth_status");
    if (status.error || status.data?.provider !== "supabase" || status.data?.linked !== false ||
        status.data?.canonical_id !== null) { outcome = "denied"; throw new Error("Denied"); }
    const initial = await client.auth.mfa.listFactors();
    const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (initial.error || initial.data.all.length !== 0 || assurance.error ||
        assurance.data.currentLevel !== "aal1") { outcome = "denied"; throw new Error("Denied"); }
    const adapter: Parameters<typeof beginStagingTotp>[0] = {
      projectUrl: STAGING,
      getUser: () => client.auth.getUser(),
      listFactors: () => client.auth.mfa.listFactors(),
      getAuthenticatorAssuranceLevel: () => client.auth.mfa.getAuthenticatorAssuranceLevel(),
      enroll: async input => {
        const r = await client.auth.mfa.enroll(input);
        return { data: r.data?.type === "totp" ? r.data : null, error: r.error };
      },
      challengeAndVerify: input => client.auth.mfa.challengeAndVerify(input),
      unenroll: input => client.auth.mfa.unenroll(input),
    };
    enrollmentAttempted = true;
    const factor = await beginStagingTotp(adapter, user.id, true);
    if (!factor) throw new Error("Enrollment failed");
    // Only for disposable synthetic accounts. Never display or store the secret.
    const verified = await verifyStagingTotp(adapter, user.id, factor.factorId, await syntheticTotp(factor.secret));
    if (!verified) throw new Error("Verification failed");
    if (!await removeStagingTotp(adapter, user.id, factor.factorId, true)) throw new Error("Removal failed");
    const after = await client.auth.mfa.listFactors();
    factorRemoved = !after.error && after.data.all.length === 0;
    if (factorRemoved) outcome = "passed";
  } catch {
    if (outcome !== "denied") outcome = "failed";
  } finally {
    let cleanupFailed = false;
    if (signedIn) {
      try { cleanupFailed = !!(await client.auth.signOut({ scope: "local" })).error; }
      catch { cleanupFailed = true; }
    }
    if (cleanupFailed || (enrollmentAttempted && !factorRemoved)) outcome = "cleanup-required";
  }
  return outcome;
}
