import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseAuthProvider, mayOfferLinkedRecovery } from "./routing.ts";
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

import {accountSecurityRoute,changeFirebasePassword} from "./account-security.ts";
const identities=all.map(provider=>({provider,subject:"synthetic-"+provider,passwordEnabled:true}));
test("security actions never switch to an unrelated auth provider",()=>{
  for(const [provider,route] of [["supabase","supabase-native"],["firebase","firebase-native"],["workos","workos-hosted"]]){
    assert.equal(accountSecurityRoute(provider,"change-password",identities,false),route);
    assert.equal(accountSecurityRoute(provider,"recover-password",identities,false),route);
    assert.equal(accountSecurityRoute(provider,"manage-sessions",[],false),"unavailable");
  }
  assert.equal(accountSecurityRoute("firebase","change-password",identities,true),"unavailable");
  assert.equal(accountSecurityRoute("workos","change-password",[{provider:"workos",subject:"sso",passwordEnabled:false}],false),"external-identity-provider");
});
const fUser={uid:"firebase-user",email:"student@example.test",emailVerified:true,providerData:[{providerId:"password"}]};
const oldPassword="old-test-password";
const newPassword="new-test-password";
const basePasswordAuth=()=>({
  projectId:"zertainity-staging",currentUser:()=>fUser,reload:async()=>{},
  authorizeCurrentLink:async()=>true,reserveAttempt:async()=>true,
  reauthenticate:async()=>({user:fUser}),updatePassword:async()=>{},
});
test("Firebase password change requires fresh same-user credential proof and exact link",async()=>{
  let updated=false,checks=0,reservations=0;
  const auth={...basePasswordAuth(),authorizeCurrentLink:async(s)=>{assert.equal(s,fUser.uid);checks++;return true;},
    reserveAttempt:async(s)=>{assert.equal(s,fUser.uid);reservations++;return true;},
    reauthenticate:async(u,email,p)=>{
    assert.equal(u,fUser);assert.equal(email,fUser.email);assert.equal(p,oldPassword);return {user:fUser};
  },updatePassword:async(u,p)=>{assert.equal(u,fUser);assert.equal(p,newPassword);updated=true;}};
  assert.equal(await changeFirebasePassword(auth,fUser.uid,oldPassword,newPassword,newPassword),"changed");
  assert.equal(updated,true);assert.equal(checks,2);assert.equal(reservations,1);
});
test("Firebase denies social-only account, wrong account, failed fresh proof and session switch",async()=>{
  const notPassword={...fUser,providerData:[{providerId:"google.com"}]};
  let updated=0;
  const base={...basePasswordAuth(),updatePassword:async()=>{updated++;}};
  for(const auth of [{...base,currentUser:()=>notPassword},{...base,currentUser:()=>({...fUser,emailVerified:false})},
    {...base,projectId:"production"},{...base,authorizeCurrentLink:async()=>false},{...base,reserveAttempt:async()=>false},
    {...base,reauthenticate:async()=>({user:{...fUser}})},{...base,reauthenticate:async()=>{throw Error("denied");}},{...base,currentUser:()=>null}]){
    assert.equal(await changeFirebasePassword(auth,fUser.uid,oldPassword,newPassword,newPassword),"denied");
  }
  let calls=0;
  assert.equal(await changeFirebasePassword({...base,currentUser:()=>++calls===1?fUser:{...fUser,uid:"other"}},fUser.uid,oldPassword,newPassword,newPassword),"denied");
  let proofs=0;
  assert.equal(await changeFirebasePassword({...base,authorizeCurrentLink:async()=>++proofs===1},fUser.uid,oldPassword,newPassword,newPassword),"denied");
  const mutable={...fUser};
  assert.equal(await changeFirebasePassword({...base,currentUser:()=>mutable,reauthenticate:async()=>{mutable.email="other@example.test";return {user:mutable};}},fUser.uid,oldPassword,newPassword,newPassword),"denied");
  assert.equal(updated,0);
});
test("Firebase password change reports ambiguous provider mutation and never retries",async()=>{
  let attempted=0;
  const auth={...basePasswordAuth(),updatePassword:async()=>{attempted++;throw Error("network after mutation");}};
  assert.equal(await changeFirebasePassword(auth,fUser.uid,oldPassword,newPassword,newPassword),"indeterminate");
  assert.equal(attempted,1);
});


import { suggestLinkedRecovery } from "./routing.ts";
test("malformed serialized routing contexts cannot select an issuer", () => {
  for (const context of [null, {}, {kind:"public-entry",purpose:"unknown"},
    {kind:"linked-recovery", linkedProviders:all, privileged:"false"},
    {kind:"linked-recovery", linkedProviders:["firebase","firebase"], privileged:false},
    {kind:"linked-recovery", linkedProviders:["unknown","firebase"], privileged:false},
    {kind:"linked-recovery", linkedProviders:"firebase", privileged:false}])
    assert.equal(chooseAuthProvider(context,authHealth,all,now),null);
  assert.equal(chooseAuthProvider(linked(),authHealth,["firebase","unknown"],now),null);
});
test("outage recovery excludes the failed issuer and is not a login retry", () => {
  assert.equal(suggestLinkedRecovery(linked(),"firebase","provider-unavailable",authHealth,all,now),"supabase");
  assert.equal(suggestLinkedRecovery(linked(["firebase"]),"firebase","provider-unavailable",authHealth,all,now),null);
  assert.equal(suggestLinkedRecovery(linked(["supabase"]),"firebase","provider-unavailable",authHealth,all,now),null);
  assert.equal(suggestLinkedRecovery(linked(all,true),"supabase","provider-unavailable",authHealth,all,now),null);
  for (const failure of ["bad-credentials","mfa-required","account-disabled","unauthorized","unknown","user-cancelled"])
    assert.equal(suggestLinkedRecovery(linked(),"firebase",failure,authHealth,all,now),null);
});
test("synthetic pressure sweep never routes recovery to a failed, disabled, unlinked or exhausted provider", () => {
  for (let i=0;i<1000;i++) {
    const quota=i/999;
    const health={supabase:ok({quotaUsedRatio:quota}),firebase:ok({latencyMs:i}),workos:ok({quotaUsedRatio:1})};
    const result=suggestLinkedRecovery(linked(),"firebase","provider-unavailable",health,all,now);
    assert.equal(result,quota===1?null:"supabase");
    assert.equal(suggestLinkedRecovery(linked(["firebase","workos"]),"firebase","provider-unavailable",health,all,now),null);
    assert.equal(suggestLinkedRecovery(linked(),"firebase","provider-unavailable",health,["firebase","workos"],now),null);
  }
});
test("malformed account security contracts and database identifiers fail closed",async()=>{
  for(const invalid of [null,[{provider:"firebase",subject:"u",passwordEnabled:"false"}],[{provider:"firebase",subject:" ",passwordEnabled:true}]])
    assert.equal(accountSecurityRoute("firebase","change-password",invalid,false),"unavailable");
  assert.equal(accountSecurityRoute("firebase","other",identities,false),"unavailable");
  assert.equal(accountSecurityRoute("firebase","change-password",identities,"false"),"unavailable");
  assert.equal(await resolve(verified,[{...mapping,canonicalId:[canonicalId]}]),null);
  assert.equal(await resolve(verified,[null]),null);
  assert.equal(await changeFirebasePassword(null,"uid","old",null,null),"denied");
});
