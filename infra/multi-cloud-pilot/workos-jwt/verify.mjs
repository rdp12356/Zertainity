// Server-only staging verifier. No application session issuance or browser use.
// Do not deploy before the configured issuer/JWKS are independently confirmed.
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify } from "jose";

const CLIENT = "client_01MASPQZ98FNZNXQ5S989QH13M";
const ISSUER = "https://api.workos.com/user_management/" + CLIENT;
const JWKS = "https://api.workos.com/sso/jwks/" + CLIENT;
const fixedKeySet = createRemoteJWKSet(new URL(JWKS), {
  timeoutDuration: 5_000,
  cooldownDuration: 30_000,
  cacheMaxAge: 300_000,
});

// A trusted server-side dependency can substitute a local JWKS for tests.
// Never select a key resolver, endpoint, algorithm, or trust config from a request.
export function createStagingWorkosVerifier(resolveKey = fixedKeySet) {
  return async (token, expected) => {
    if (typeof token !== "string" || !token || token.length > 16_384 ||
      expected?.issuer !== ISSUER || expected?.clientId !== CLIENT || expected?.jwksUrl !== JWKS ||
      !Array.isArray(expected.algorithms) || expected.algorithms.length !== 1 || expected.algorithms[0] !== "RS256") {
      throw new Error("Untrusted WorkOS verification input");
    }
    const header = decodeProtectedHeader(token);
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid || header.kid.length > 128 ||
      header.jku != null || header.jwk != null || header.x5u != null || header.x5c != null) {
      throw new Error("Untrusted WorkOS header");
    }
    const {payload} = await jwtVerify(token, resolveKey, {
      algorithms: ["RS256"],
      issuer: ISSUER,
      requiredClaims: ["iss", "sub", "client_id", "sid", "iat", "exp", "auth_time"],
      maxTokenAge: "5m",
      clockTolerance: 0,
    });
    if (payload.client_id !== CLIENT || typeof payload.sub !== "string" || !/^user_[A-Za-z0-9]{1,120}$/.test(payload.sub) ||
      typeof payload.sid !== "string" || !/^session_[A-Za-z0-9]{1,120}$/.test(payload.sid) ||
      !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || !Number.isSafeInteger(payload.auth_time) ||
      payload.auth_time > payload.iat || payload.exp <= payload.iat || payload.act != null || payload.impersonator != null) {
      throw new Error("Untrusted WorkOS claims");
    }
    // WorkOS AuthKit access tokens may omit aud; exact client_id is mandatory.
    // The downstream fresh-auth exchange enforces freshness and exact user match.
    return payload;
  };
}
export const verifyStagingWorkosJwt = createStagingWorkosVerifier();
