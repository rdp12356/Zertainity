import { probeGateway, type HyperdriveBinding } from "./database.ts";

export type Env = {
  GATEWAY_ORIGIN: string;
  HYPERDRIVE: HyperdriveBinding;
  DIAGNOSTIC_NONCE?: string;
};

function response(message: string, status: number) {
  return new Response(message, { status, headers: {
    "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, private",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "X-Robots-Tag": "noindex, nofollow",
  } });
}

async function matchNonce(provided: string, expected: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(provided) || !/^[a-f0-9]{64}$/.test(expected)) return false;
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const encoder = new TextEncoder();
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(expected));
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(provided));
}

export async function handleGateway(request: Request, env: Env, probe = probeGateway): Promise<Response> {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || url.origin !== env.GATEWAY_ORIGIN ||
    !/^zertainity-workos-gateway\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)) {
    return response("Not configured.", 503);
  }
  if (request.method !== "GET") return response("Not found.", 404);
  if (url.pathname === "/" && !url.search) return response("Zertainity staging gateway. Account linking is not enabled.", 200);
  // A temporary random diagnostic route is deployed for the integration probe
  // only, then disabled. It never receives a user identity or any token.
  if (!env.DIAGNOSTIC_NONCE || url.search || !url.pathname.startsWith("/diagnostic/") ||
    !await matchNonce(url.pathname.slice("/diagnostic/".length), env.DIAGNOSTIC_NONCE)) return response("Not found.", 404);
  try {
    return await probe(env.HYPERDRIVE) ? response("Restricted staging database connection verified.", 200)
      : response("Staging database verification failed.", 503);
  } catch {
    return response("Staging database verification unavailable.", 503);
  }
}

export default { fetch: (request: Request, env: Env) => handleGateway(request, env) };
