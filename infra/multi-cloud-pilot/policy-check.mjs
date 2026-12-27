import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseAuthProvider, chooseDatabase, mayOfferLinkedRecovery } from "./routing.ts";
import { resolveCanonicalIdentity } from "./identity.ts";

const now = 100_000;
const ok = (overrides = {}) => ({ state: "healthy", observedAtMs: now, latencyMs: 100, quotaUsedRatio: 0.2, ...overrides });
const all = ["supabase", "firebase", "workos"];
const linked = (providers = all, privileged = false) => ({ kind: "linked-recovery", linkedProviders: providers, privileged });
const authHealth = { supabase: ok(), firebase: ok({ latencyMs: 10 }), workos: ok({ quotaUsedRatio: 0.8 }) };
test("public entry preserves existing issuer and separates signup and organization flows", () => {
  for (const [purpose, provider] of [["existing", "supabase"], ["student-signup", "firebase"], ["institution", "workos"]])
    assert.equal(chooseAuthProvider({ kind: "public-entry", purpose }, authHealth, all, now), provider);
});
test("linked recovery chooses only enabled and linked providers by health and pressure", () => {
  assert.equal(chooseAuthProvider(linked(), authHealth, all, now), "firebase");
  assert.equal(chooseAuthProvider(linked(["supabase"]), authHealth, all, now), "supabase");
  assert.equal(chooseAuthProvider(linked(), authHealth, ["workos"], now), "workos");
  assert.equal(chooseAuthProvider(linked(), { ...authHealth, firebase: ok({ quotaUsedRatio: 0.99 }) }, all, now), "supabase");
});
test("privileged users cannot be rerouted away from Supabase", () => {
  assert.equal(chooseAuthProvider(linked(all, true), authHealth, all, now), "supabase");
  assert.equal(chooseAuthProvider(linked(["firebase"], true), authHealth, all, now), null);
});
test("no implicit provider switch for new or existing public logins", () => {
  assert.equal(chooseAuthProvider({kind:"public-entry",purpose:"existing"}, { ...authHealth, supabase: ok({state:"down"})}, all, now), null);
  assert.equal(chooseAuthProvider({kind:"public-entry",purpose:"student-signup"}, authHealth, ["supabase"], now), null);
});
test("missing, stale, future, malformed and exhausted health samples fail closed", () => {
  for (const h of [undefined, ok({observedAtMs: now-60_001}), ok({observedAtMs: now+1}), ok({latencyMs: NaN}), ok({quotaUsedRatio: 1}), ok({quotaUsedRatio: -1}), ok({state:"down"}), ok({state:"quota-exhausted"})])
    assert.equal(chooseAuthProvider(linked(["firebase"]), {firebase:h}, all, now), null);
});
test("only provider outage permits offering user-driven recovery", () => {
  assert.equal(mayOfferLinkedRecovery("provider-unavailable"), true);
  for (const failure of ["bad-credentials","mfa-required","account-disabled","unauthorized","user-cancelled","unknown"])
    assert.equal(mayOfferLinkedRecovery(failure), false);
});
const health = { supabase: ok({latencyMs:400}), neon:ok({latencyMs:10}), mongodb:ok() };
const options = { neonEnabled:true, mongoEnabled:true, replica:{verified:true, replayLagMs:300, observedAtMs:now} };
test("only public catalog reads use Neon under healthy fresh replication", () => {
  assert.deepEqual(chooseDatabase("public-catalog-read", health, options, now), {database:"neon",mode:"read"});
  for (const w of ["core-read","authorization"]) assert.deepEqual(chooseDatabase(w,health,options,now),{database:"supabase",mode:"read"});
  assert.deepEqual(chooseDatabase("core-write",health,options,now),{database:"supabase",mode:"write"});
});
test("replica disabled, lagging, unverified or stale uses primary", () => {
  for (const o of [{...options,neonEnabled:false},{...options,replica:undefined},{...options,replica:{...options.replica,replayLagMs:5001}},{...options,replica:{...options.replica,verified:false}},{...options,replica:{...options.replica,observedAtMs:now-60001}}])
    assert.equal(chooseDatabase("public-catalog-read",health,o,now).database,"supabase");
});
test("primary outage fails closed for writes, private reads and authorization", () => {
  const failed = {...health,supabase:ok({state:"down"})};
  for (const w of ["core-write","core-read","authorization"]) assert.equal(chooseDatabase(w,failed,options,now).database,null);
  assert.equal(chooseDatabase("public-catalog-read",failed,options,now).database,"neon");
  assert.equal(chooseDatabase("public-catalog-read",failed,{...options,replica:undefined},now).database,null);
});
test("Mongo document ownership never redirects to another database", () => {
  assert.deepEqual(chooseDatabase("document-write",health,options,now),{database:"mongodb",mode:"write"});
  assert.equal(chooseDatabase("document-read",health,{...options,mongoEnabled:false},now).database,null);
  assert.equal(chooseDatabase("document-write",{...health,mongodb:ok({state:"down"})},options,now).database,null);
});
const trust = {firebase:{issuer:"https://securetoken.google.com/staging-test",audience:"staging-test"}};
const verified = {...trust.firebase,subject:"test-subject",expiresAtMs:now+1000};
const canonicalId = "b5c7cbab-b73d-4475-af3e-15f706efd66a";
const mapping = {canonicalId,status:"active",privileged:false};
const resolve = (v=verified,m=[mapping],t=trust) => resolveCanonicalIdentity("firebase","synthetic-token",t,{verify:async()=>v,lookup:async()=>m},now);
test("canonical identity resolves by exact verified issuer and subject, not email", async () => {
  assert.equal(await resolveCanonicalIdentity("firebase","synthetic-token",trust,{
    verify:async()=>verified,lookup:async(...args)=> {
      assert.deepEqual(args,["firebase",verified.issuer,verified.subject]); return [mapping];
    }},now),canonicalId);
});
test("unverified, wrong issuer, audience or expired token rejected", async () => {
  for(const v of [null,{...verified,issuer:"https://evil.invalid"},{...verified,audience:"other"},{...verified,expiresAtMs:now},{...verified,subject:""}])
    assert.equal(await resolve(v),null);
  assert.equal(await resolve(verified,[mapping],{}),null);
});
test("missing, conflicting, disabled or privileged third-party link is denied", async () => {
  for(const m of [[],[mapping,mapping],[{...mapping,status:"disabled"}],[{...mapping,privileged:true}],[{...mapping,canonicalId:"not-a-uuid"}]])
    assert.equal(await resolve(verified,m),null);
});
test("verifier outage and DB lookup failure deny access", async () => {
  assert.equal(await resolveCanonicalIdentity("firebase","synthetic-token",trust,{verify:async()=>{throw Error("unavailable")},lookup:async()=>[mapping]},now),null);
  assert.equal(await resolveCanonicalIdentity("firebase","synthetic-token",trust,{verify:async()=>verified,lookup:async()=>{throw Error("unavailable")}},now),null);
});
