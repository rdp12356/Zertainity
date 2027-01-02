import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handlePilot } from "./worker.ts";

const origin = "https://pilot.example.test";
const config = { PILOT_ORIGIN: origin, WORKOS_CLIENT_ID: "client_test", PILOT_AUTH_MODE: "public-pkce" };
const noFetch = async () => { assert.fail("unexpected upstream request"); };
const request = (path, headers = {}) => new Request(origin + path, { headers });
async function begin() {
  const start = await handlePilot(request("/login"), config, noFetch);
  assert.equal(start.status, 302);
  const auth = new URL(start.headers.get("location"));
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const [state, verifier] = cookie.split("=")[1].split(".");
  assert.equal(auth.origin, "https://api.workos.com");
  assert.equal(auth.searchParams.get("redirect_uri"), origin + "/callback");
  assert.equal(auth.searchParams.get("state"), state);
  assert.equal(auth.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
  assert.match(start.headers.get("set-cookie"), /Secure; HttpOnly; SameSite=Lax; Max-Age=600/);
  assert.equal(start.headers.get("cache-control"), "no-store, private");
  return { state, verifier, cookie };
}
test("default and production configurations fail closed", async () => {
  assert.equal((await handlePilot(request("/login"), {}, noFetch)).status, 503);
  assert.equal((await handlePilot(request("/login"), { ...config, PILOT_AUTH_MODE: "" }, noFetch)).status, 503);
  const prod = "https://zertainity.in";
  assert.equal((await handlePilot(new Request(prod + "/login"), { ...config, PILOT_ORIGIN: prod }, noFetch)).status, 503);
});
test("login uses fresh state, PKCE and fixed redirect", async () => {
  assert.notEqual((await begin()).state, (await begin()).state);
});
test("rejects missing, mismatched, expired and duplicate callback state", async () => {
  const { state, verifier, cookie } = await begin();
  const valid = "/callback?code=code&state=" + state;
  const expired = cookie.split("=")[0] + "=" + state + "." + verifier + ".1000000000";
  for (const req of [request(valid), request(valid + "&state=" + state, { Cookie: cookie }),
    request("/callback?code=code&state=" + "a".repeat(64), { Cookie: cookie }),
    request(valid, { Cookie: expired }), request(valid, { Cookie: cookie + "; " + cookie })]) {
    const res = await handlePilot(req, config, noFetch);
    assert.equal(res.status, 400);
    assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
  }
});
test("successful exchange verifies user but never exposes tokens or personal data", async () => {
  const { state, verifier, cookie } = await begin();
  const res = await handlePilot(request("/callback?code=code&state=" + state, { Cookie: cookie }), config, async (url, init) => {
    assert.equal(url, "https://api.workos.com/user_management/authenticate");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), { client_id: "client_test", grant_type: "authorization_code", code: "code", code_verifier: verifier });
    return Response.json({ user: { id: "user_test", email_verified: true, email: "private@example.test" }, access_token: "private-token" });
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
  const body = await res.text();
  assert.match(body, /does not sign you into Zertainity/);
  assert.doesNotMatch(body, /private|user_test/);
});
test("unverified accounts, impersonation and upstream failures are denied", async () => {
  const { state, cookie } = await begin();
  const req = request("/callback?code=code&state=" + state, { Cookie: cookie });
  for (const upstream of [
    async () => Response.json({ user: { id: "user_test", email_verified: false }, access_token: "token" }),
    async () => Response.json({ user: { id: "user_test", email_verified: true }, access_token: "token", impersonator: {} }),
    async () => new Response("provider error", { status: 401 }),
  ]) assert.equal((await handlePilot(req, config, upstream)).status, 401);
  assert.equal((await handlePilot(req, config, async () => { throw new Error("private error"); })).status, 503);
});
