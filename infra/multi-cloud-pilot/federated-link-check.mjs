import test from "node:test";
import assert from "node:assert/strict";
import { verifyFreshFirebase, verifyFreshSupabase, completeStagingLink } from "./federated-link.ts";
const now=1_800_000_000_000;
const F="https://securetoken.google.com/zertainity-staging";
const S="https://ukkqhhwsshbathamszbi.supabase.co/auth/v1";
const W="https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M";
const uid="00000000-0000-4000-8000-000000000201", sid="00000000-0000-4000-8000-000000000301";
const fc={iss:F,aud:"zertainity-staging",uid:"synthetic-f",sub:"synthetic-f",email_verified:true,
  auth_time:now/1000-60,iat:now/1000-10,exp:now/1000+300,firebase:{sign_in_provider:"google.com"}};
const fb=(c=fc)=>({verifyIdToken:async(t,revoked)=>{assert.equal(revoked,true);return c;}});
test("Firebase delegates signature and revocation to Admin SDK and pins staging identity",async()=>{
  assert.deepEqual(await verifyFreshFirebase(fb(),"token",now),{provider:"firebase",issuer:F,subject:fc.sub,authenticatedAtMs:fc.auth_time*1000});
});
test("Firebase rejects wrong project, stale auth, unverified email, anonymous, tenant, expired, wrong uid",async()=>{
  for(const c of [{...fc,aud:"other"},{...fc,iss:"https://evil.invalid"},{...fc,auth_time:now/1000-301},{...fc,email_verified:false},
    {...fc,firebase:{sign_in_provider:"anonymous"}},{...fc,firebase:{sign_in_provider:"password",tenant:"x"}},{...fc,exp:now/1000},
    {...fc,uid:"another"},{...fc,iat:now/1000+5}])
    assert.equal(await verifyFreshFirebase(fb(c),"token",now),null);
  assert.equal(await verifyFreshFirebase({verifyIdToken:async()=>{throw Error("revoked")}},"token",now),null);
});
const sc={iss:S,aud:"authenticated",role:"authenticated",sub:uid,session_id:sid,is_anonymous:false,exp:now/1000+300};
const user={id:uid,role:"authenticated",is_anonymous:false,email_confirmed_at:"2026-01-01T00:00:00Z"};
const ss={active:true,privileged:false,createdAtMs:now-60_000};
function legacy(c=sc,u=user,s=ss){return {
  getClaims:async()=>({data:{claims:c},error:null}),getUser:async()=>({data:{user:u},error:null}),
  lookupSession:async(id,owner)=>{assert.equal(id,sid);assert.equal(owner,uid);return s;}
};}
test("Supabase requires matched live session, verified user and recent fresh session",async()=>{
  assert.deepEqual(await verifyFreshSupabase(legacy(),"token",now),{canonicalId:uid,issuer:S,sessionId:sid,authenticatedAtMs:ss.createdAtMs});
});
test("Supabase rejects wrong issuer, anonymous user, changed account, stale session, privilege and revocation",async()=>{
  for(const a of [legacy({...sc,iss:"https://other.invalid/auth/v1"}),legacy({...sc,is_anonymous:true}),legacy(sc,{...user,id:sid}),
    legacy(sc,{...user,banned_until:"2099-01-01T00:00:00Z"}),legacy(sc,user,{...ss,active:false}),legacy(sc,user,{...ss,privileged:true}),
    legacy(sc,user,{...ss,createdAtMs:now-301_000}),legacy(sc,user,null)])
    assert.equal(await verifyFreshSupabase(a,"token",now),null);
});
const input={state:"a".repeat(64),browserBinding:"b".repeat(64),legacyToken:"legacy",externalTokenOrCode:"external"};
const challenge={provider:"firebase",canonicalId:uid,sessionId:sid,startedAtMs:now-30_000,expiresAtMs:now+200_000};
const lp={canonicalId:uid,issuer:S,sessionId:sid,authenticatedAtMs:now-60_000};
const ep={provider:"firebase",issuer:F,subject:"synthetic-f",authenticatedAtMs:now-10_000};
function fixture(c=challenge,l=lp,e=ep,w=true){
  const events=[];let consumed=false;
  return {events,deps:{
    consumeChallenge:async(state,binding)=>{events.push("consume");if(consumed||state!==input.state||binding!==input.browserBinding)return null;consumed=true;return c;},
    verifyLegacy:async()=>{events.push("legacy");return l;},verifyExternal:async()=>{events.push("external");return e;},
    writeApprovedLink:async(link)=>{events.push(link);return w;}
  }};
}
test("dual proof links only exact IDs; same challenge is single-use",async()=>{
  const x=fixture();assert.equal(await completeStagingLink(input,x.deps,now),"linked");
  assert.deepEqual(x.events,["consume","legacy","external",{provider:"firebase",issuer:F,subject:"synthetic-f",canonicalId:uid}]);
  assert.equal(await completeStagingLink(input,x.deps,now),"denied");
});
test("WorkOS route requires fresh provider proof and canonical approval",async()=>{
  const x=fixture({...challenge,provider:"workos"},lp,{...ep,provider:"workos",issuer:W,subject:"user_synthetic"});
  assert.equal(await completeStagingLink(input,x.deps,now),"linked");
});
test("wrong browser binding, expired challenge, cross-account session, wrong issuer and stale external auth never write",async()=>{
  for(const [i,x] of [[{...input,browserBinding:"c".repeat(64)},fixture()],[input,fixture({...challenge,expiresAtMs:now})],
    [input,fixture(challenge,{...lp,sessionId:uid})],[input,fixture(challenge,lp,{...ep,issuer:W})],
    [input,fixture(challenge,lp,{...ep,authenticatedAtMs:now-60_000})],
    [input,fixture(challenge,lp,null)]]) {
    assert.equal(await completeStagingLink(i,x.deps,now),"denied");
    assert.equal(x.events.some(v=>typeof v==="object"),false);
  }
});
test("database approval denial and exception fail closed, no retry",async()=>{
  const x=fixture(challenge,lp,ep,false);assert.equal(await completeStagingLink(input,x.deps,now),"denied");
  const y=fixture();y.deps.writeApprovedLink=async()=>{throw Error("db failure");};
  assert.equal(await completeStagingLink(input,y.deps,now),"denied");
});
