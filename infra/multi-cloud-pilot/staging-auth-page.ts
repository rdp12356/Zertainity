// Dedicated staging browser test, not application session issuance.
const STAGING_URL = "https://ukkqhhwsshbathamszbi.supabase.co";
const PREVIEW_HOST = /^zertainity-[a-z0-9-]+-johans-projects-8eb6501a\.vercel\.app$/;
export function isStagingAuthPage(origin: string, expectedHost: string, publishableKey: string): boolean {
  return PREVIEW_HOST.test(expectedHost) && origin === "https://" + expectedHost &&
    /^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishableKey);
}
export function isSyntheticAuthInput(email: string, password: string): boolean {
  return /^auth-pilot-[0-9]{1,20}@example\.invalid$/.test(email) &&
    typeof password === "string" && password.length >= 12 && password.length <= 256;
}

type Result = "signed-in-isolated" | "denied" | "unavailable" | "unexpected-status" | "logout-unverified";
type Request = typeof fetch;
type Input = { origin: string; expectedHost: string; publishableKey: string; email: string; password: string };

export async function testStagingSignIn(input: Input, request: Request = fetch): Promise<Result> {
  if (!isStagingAuthPage(input.origin, input.expectedHost, input.publishableKey) ||
      !isSyntheticAuthInput(input.email, input.password)) return "denied";
  let token: string | undefined;
  let result: Result = "unavailable";
  const call = (path: string, body: object, bearer?: string) => request(STAGING_URL + path, {
    method: "POST", redirect: "error", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(10_000),
    headers: { apikey: input.publishableKey, "Content-Type": "application/json", ...(bearer ? { Authorization: "Bearer " + bearer } : {}) },
    body: JSON.stringify(body),
  });
  try {
    const response = await call("/auth/v1/token?grant_type=password", {email: input.email, password: input.password});
    if (!response.ok) return response.status >= 400 && response.status < 500 && response.status !== 429 ? "denied" : "unavailable";
    const data = await response.json();
    if (typeof data?.access_token !== "string" || !data.access_token || data.access_token.length > 16384) return "unexpected-status";
    token = data.access_token;
    // No session is persisted, and no canonical identity is returned to the UI.
    const status = await call("/rest/v1/rpc/zertainity_staging_auth_status", {}, token);
    if (!status.ok) result = "unexpected-status";
    else {
      const value = await status.json();
      result = value?.provider === "supabase" && value.linked === false && value.canonical_id === null
        ? "signed-in-isolated" : "unexpected-status";
    }
  } catch { result = "unavailable"; }
  finally {
    if (token) {
      try {
        if (!(await call("/auth/v1/logout?scope=local", {}, token)).ok) result = "logout-unverified";
      } catch { result = "logout-unverified"; }
    }
  }
  return result;
}

// TOTP generation for disposable synthetic preview fixtures only.
export async function syntheticTotp(secret: string, now = Date.now()): Promise<string> {
  if (!/^[A-Z2-7]{16,128}={0,6}$/.test(secret) || !Number.isFinite(now) || now < 0) throw new Error("Invalid synthetic factor");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0, value = 0;
  for (const char of secret.replace(/=+$/, "")) {
    const n = alphabet.indexOf(char);
    if (n < 0) throw new Error("Invalid synthetic factor");
    value = (value << 5) | n;
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  const count = new ArrayBuffer(8);
  new DataView(count).setBigUint64(0, BigInt(Math.floor(now / 30_000)));
  const key = await crypto.subtle.importKey("raw", new Uint8Array(bytes), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, count));
  const offset = mac[mac.length - 1] & 15;
  return String((new DataView(mac.buffer).getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

