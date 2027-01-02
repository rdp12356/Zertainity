// Hosting is not an identity provider. Never allow a hosted preview to speak to production auth.
export const STAGING_SUPABASE_ORIGIN = "https://ukkqhhwsshbathamszbi.supabase.co";
export const PRODUCTION_SUPABASE_ORIGIN = "https://lsnhzyknfuufscnpixve.supabase.co";
export const PILOT_BRANCH = "staging/multi-cloud-policy-pilot";
const PREVIEW_HOST = /^zertainity-[a-z0-9-]+-johans-projects-8eb6501a\.vercel\.app$/;

type Env = Readonly<Record<string, string | undefined>>;
export function isPublishableKey(value: string): boolean {
  if (/^sb_publishable_[a-zA-Z0-9_-]{10,}$/.test(value)) return true;
  // Legacy JWT is accepted only with the public anon role; this is a build
  // sanity check, not token validation. Supabase itself verifies credentials.
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return false;
  try { return JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")).role === "anon"; }
  catch { return false; }
}
export function hostedAuthBuild(env: Env, url: string, key: string) {
  const cf = env.CF_PAGES === "1", vercel = env.VERCEL === "1" || Boolean(env.VERCEL_ENV);
  const preview = (cf && env.CF_PAGES_BRANCH !== "main") || (vercel && env.VERCEL_ENV !== "production");
  const production = !preview && ((cf && env.CF_PAGES_BRANCH === "main") || (vercel && env.VERCEL_ENV === "production"));
  const branch = env.VERCEL_GIT_COMMIT_REF || env.CF_PAGES_BRANCH;
  const isolated = branch === PILOT_BRANCH && url === STAGING_SUPABASE_ORIGIN && isPublishableKey(key);
  const blocked = preview && !isolated;
  if (production && (url !== PRODUCTION_SUPABASE_ORIGIN || !isPublishableKey(key))) {
    throw new Error("Hosted production requires the exact production Supabase origin and a public client key.");
  }
  const host = env.VERCEL_URL || "";
  const stagingKey = env.VITE_AUTH_STAGING_PUBLISHABLE_KEY || "";
  const stagingPage = preview && env.VERCEL_ENV === "preview" && branch === PILOT_BRANCH &&
    env.VITE_AUTH_STAGING_ENABLED === "true" && PREVIEW_HOST.test(host) &&
    /^sb_publishable_[a-zA-Z0-9_-]{10,}$/.test(stagingKey);
  return { blocked, stagingPage, host: stagingPage ? host : "", stagingKey: stagingPage ? stagingKey : "" };
}
