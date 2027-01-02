import test from "node:test";
import assert from "node:assert/strict";
import { linkVerifiedAccounts } from "./link-gateway.ts";

const config = {
  workosClientId: "client_01MASPQZ98FNZNXQ5S989QH13M",
  supabaseProjectRef: "ukkqhhwsshbathamszbi",
  supabasePublishableKey: "sb_publishable_test",
};
const legacy = { id: "00000000-0000-4000-8000-000000000101", role: "authenticated", is_anonymous: false,
  email_confirmed_at: "2026-01-01T00:00:00Z", email: "legacy@example.invalid" };
const workos = { user: { id: "user_test", email_verified: true, email: "different@example.invalid" }, access_token: "private" };
const proofs = { code: "one-time", verifier: "a".repeat(64), legacyAccessToken: "a.b.c" };
const forbidden = async () => assert.fail("unexpected network or mapping");
const upstream = (l = legacy, w = workos) => async (url, init) => {
  assert.equal(init.redirect, "error");
  if (url === "https://ukkqhhwsshbathamszbi.supabase.co/auth/v1/user") {
    assert.equal(init.headers.Authorization, "Bearer a.b.c");
    return l instanceof Response ? l : Response.json(l);
  }
  assert.equal(url, "https://api.workos.com/user_management/authenticate");
  assert.deepEqual(JSON.parse(init.body), { client_id: config.workosClientId,
    grant_type: "authorization_code", code: proofs.code, code_verifier: proofs.verifier });
  return w instanceof Response ? w : Response.json(w);
};
test("mapping receives only independently verified IDs, not matched emails or tokens", async () => {
  let calls = 0;
  assert.equal(await linkVerifiedAccounts(config, proofs, async link => {
    calls++;
    assert.deepEqual(link, { clientId: config.workosClientId, workosSubject: "user_test", legacyUserId: legacy.id });
    return true;
  }, upstream()), "linked");
  assert.equal(calls, 1);
});
test("wrong environments or malformed proofs fail closed without upstream calls", async () => {
  for (const bad of [{ ...config, workosClientId: "client_other" }, { ...config, supabaseProjectRef: "lsnhzyknfuufscnpixve" },
    { ...config, supabasePublishableKey: "service_role" }])
    assert.equal(await linkVerifiedAccounts(bad, proofs, forbidden, forbidden), "unavailable");
  for (const bad of [{ ...proofs, verifier: "wrong" }, { ...proofs, legacyAccessToken: "wrong" }, { ...proofs, code: "" }])
    assert.equal(await linkVerifiedAccounts(config, bad, forbidden, forbidden), "denied");
});
test("legacy session denied for invalid, anonymous, unconfirmed, privileged or banned users", async () => {
  for (const bad of [{ ...legacy, id: "invalid" }, { ...legacy, is_anonymous: true },
    { ...legacy, email_confirmed_at: null }, { ...legacy, role: "service_role" },
    { ...legacy, banned_until: "2099-01-01T00:00:00Z" }, new Response("", { status: 401 })])
    assert.equal(await linkVerifiedAccounts(config, proofs, forbidden, upstream(bad)), "denied");
});
test("unverified or impersonated WorkOS sessions cannot link", async () => {
  for (const bad of [{ ...workos, impersonator: {} }, { ...workos, user: { ...workos.user, email_verified: false } },
    { ...workos, user: { ...workos.user, id: "not-a-user" } }, new Response("", { status: 401 })])
    assert.equal(await linkVerifiedAccounts(config, proofs, forbidden, upstream(legacy, bad)), "denied");
});
test("rejected database mapping and upstream failures never report success", async () => {
  assert.equal(await linkVerifiedAccounts(config, proofs, async () => false, upstream()), "denied");
  assert.equal(await linkVerifiedAccounts(config, proofs, async () => { throw Error("secret"); }, upstream()), "unavailable");
  assert.equal(await linkVerifiedAccounts(config, proofs, forbidden, upstream(new Response("", { status: 503 }))), "unavailable");
  assert.equal(await linkVerifiedAccounts(config, proofs, forbidden, upstream(legacy, new Response("", { status: 429 }))), "unavailable");
});
