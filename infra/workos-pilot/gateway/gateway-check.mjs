import test from "node:test";
import assert from "node:assert/strict";
import { makeLinkWriter, probeGateway } from "./database.ts";
import { handleGateway } from "./worker.ts";

const binding = { connectionString: "test-not-a-real-credential" };
const good = { role: "zertainity_workos_gateway", can_link: true, can_read: false, can_insert: false, auth_access: false, storage_access: false };
function stub(results, calls) {
  return () => ({ connect: async () => calls.push("connect"), query: async (sql, parameters) => {
    calls.push({ sql, parameters });
    return { rows: [results.shift()] };
  }, end: async () => calls.push("end") });
}
test("writer uses fixed SQL and parameters and tears down the connection", async () => {
  const calls = [];
  const write = makeLinkWriter(binding, stub([{ linked: true }], calls));
  const link = { clientId: "client_01MASPQZ98FNZNXQ5S989QH13M", workosSubject: "user_test", legacyUserId: "00000000-0000-4000-8000-000000000001" };
  assert.equal(await write({ ...link, clientId: "client_other" }), false);
  assert.deepEqual(calls, []);
  assert.equal(await write(link), true);
  assert.equal(calls[1].sql, "select zertainity_identity.gateway_link($1::text,$2::uuid) as linked");
  assert.deepEqual(calls[1].parameters, [link.workosSubject, link.legacyUserId]);
  assert.equal(calls.at(-1), "end");
});
test("denial probe requires narrowly scoped live role and an unapproved link denial", async () => {
  const calls = [];
  assert.equal(await probeGateway(binding, stub([good, { linked: false }], calls)), true);
  assert.match(calls[2].parameters[1], /^[a-f0-9-]{36}$/);
  assert.equal(calls.at(-1), "end");
  assert.equal(await probeGateway(binding, stub([{ ...good, can_read: true }], [])), false);
  assert.equal(await probeGateway(binding, stub([good, { linked: true }], [])), false);
});
test("diagnostic is disabled without nonce and rejects wrong host and nonce", async () => {
  const origin = "https://zertainity-workos-gateway.test.workers.dev";
  const env = { GATEWAY_ORIGIN: origin, HYPERDRIVE: binding, DIAGNOSTIC_NONCE: "a".repeat(64) };
  const path = "/diagnostic/" + env.DIAGNOSTIC_NONCE;
  const noProbe = async () => assert.fail("unexpected database probe");
  assert.equal((await handleGateway(new Request(origin + path), { ...env, DIAGNOSTIC_NONCE: undefined }, noProbe)).status, 404);
  assert.equal((await handleGateway(new Request(origin + "/diagnostic/" + "b".repeat(64)), env, noProbe)).status, 404);
  assert.equal((await handleGateway(new Request("https://zertainity.in" + path), env, noProbe)).status, 503);
  assert.equal((await handleGateway(new Request(origin + path), env, async () => true)).status, 200);
  assert.equal((await handleGateway(new Request(origin + path), env, async () => { throw Error("secret"); })).status, 503);
});
