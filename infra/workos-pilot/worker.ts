// Isolated AuthKit smoke test only. Never grants application or database access.
type PilotConfig = {
  WORKOS_CLIENT_ID?: string;
  WORKOS_API_KEY?: string;
  PILOT_ORIGIN?: string;
};

const COOKIE = "__Host-zertainity-workos-pilot";
const TOKEN = /^[a-f0-9]{64}$/;
const AUTH_ENDPOINT = "https://api.workos.com/user_management/authenticate";

function response(message: string, status: number, extra: HeadersInit = {}) {
  const headers = new Headers(extra);
  headers.set("Content-Type", "text/plain; charset=utf-8");
  headers.set("Cache-Control", "no-store, private");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(message, { status, headers });
}

function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
}

async function challenge(verifier: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function cookie(value: string, age: number) {
  return `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
}

function readCookie(request: Request) {
  const entries = (request.headers.get("Cookie") || "").split(";").map(s => s.trim()).filter(s => s.startsWith(COOKIE + "="));
  if (entries.length !== 1) return null;
  const [state, verifier, expires, extra] = entries[0].slice(COOKIE.length + 1).split(".");
  if (extra !== undefined || !TOKEN.test(state || "") || !TOKEN.test(verifier || "") || !/^\d{10}$/.test(expires || "")) return null;
  const now = Math.floor(Date.now() / 1000);
  if (Number(expires) < now || Number(expires) > now + 600) return null;
  return { state, verifier };
}

// State is a browser-bound random nonce, not an account identifier.
async function matchingState(provided: string, expected: string) {
  if (!TOKEN.test(provided)) return false;
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const encode = new TextEncoder();
  const signature = await crypto.subtle.sign("HMAC", key, encode.encode(expected));
  return crypto.subtle.verify("HMAC", key, signature, encode.encode(provided));
}

function hasVerifiedUser(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  if (!result.user || typeof result.user !== "object" || result.impersonator) return false;
  const user = result.user as Record<string, unknown>;
  return typeof user.id === "string" && user.id.startsWith("user_") &&
    user.email_verified === true && typeof result.access_token === "string" && result.access_token.length > 0;
}

export async function handlePilot(request: Request, config: PilotConfig, upstream: typeof fetch = fetch): Promise<Response> {
  const { WORKOS_CLIENT_ID: clientId, WORKOS_API_KEY: apiKey, PILOT_ORIGIN: origin } = config;
  const url = new URL(request.url);
  // Default configuration is inert. Bind only to an explicitly configured HTTPS staging origin.
  if (!clientId?.startsWith("client_") || !apiKey || !origin ||
      url.protocol !== "https:" || url.origin !== origin ||
      ["zertainity.in", "www.zertainity.in", "admin.zertainity.in"].includes(url.hostname)) {
    return response("WorkOS pilot is not configured.", 503);
  }
  if (request.method !== "GET") return response("Method not allowed.", 405, { Allow: "GET" });
  if (url.pathname === "/") return response("Zertainity WorkOS staging pilot. Visit /login to test authentication. No Zertainity account access is provided.", 200);
  if (url.pathname === "/login") {
    const state = randomToken();
    const verifier = randomToken();
    const authorize = new URL("https://api.workos.com/user_management/authorize");
    authorize.search = new URLSearchParams({
      provider: "authkit", response_type: "code", client_id: clientId, redirect_uri: origin + "/callback",
      state, code_challenge: await challenge(verifier), code_challenge_method: "S256",
    }).toString();
    return response("Redirecting to WorkOS.", 302, {
      Location: authorize.toString(),
      "Set-Cookie": cookie(`${state}.${verifier}.${Math.floor(Date.now() / 1000) + 600}`, 600),
    });
  }
  if (url.pathname !== "/callback") return response("Not found.", 404);
  const clear = { "Set-Cookie": cookie("", 0) };
  const saved = readCookie(request);
  const states = url.searchParams.getAll("state");
  const codes = url.searchParams.getAll("code");
  if (url.searchParams.has("error") || !saved || states.length !== 1 || codes.length !== 1 ||
      !codes[0] || codes[0].length > 1024 || !await matchingState(states[0], saved.state)) {
    return response("Sign-in could not be verified. Start again at /login.", 400, clear);
  }
  try {
    const result = await upstream(AUTH_ENDPOINT, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: apiKey, grant_type: "authorization_code",
        code: codes[0], code_verifier: saved.verifier }),
    });
    if (!result.ok || !hasVerifiedUser(await result.json())) {
      return response("Sign-in could not be verified. Start again at /login.", 401, clear);
    }
    // Deliberately discard user data and tokens. Do not issue an app session.
    return response("WorkOS authentication verified. This staging test does not sign you into Zertainity.", 200, clear);
  } catch {
    return response("Authentication service unavailable. Try again at /login.", 503, clear);
  }
}

export default { fetch: (request: Request, config: PilotConfig) => handlePilot(request, config) };
