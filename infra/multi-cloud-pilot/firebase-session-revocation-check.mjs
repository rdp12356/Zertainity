import test from "node:test";
import assert from "node:assert/strict";
import {revokeLinkedFirebaseSessions} from "./firebase-session-revocation.ts";

const now=1_800_000_000_000;
const canonicalId="b5c7cbab-b73d-4475-af3e-15f706efd66a";
const sessionId="b5c7cbab-b73d-4475-af3e-15f706efd66b";
const input={state:"a".repeat(64),browserBinding:"b".repeat(64),
  canonicalToken:"synthetic-canonical",firebaseToken:"synthetic-firebase",
  confirmation:"all-firebase-sessions"};
const issuer="https://securetoken.google.com/zertainity-staging";
function fixture(){
  const calls=[];let used=false;
  const supabase={
    getClaims:async token=>{assert.equal(token,input.canonicalToken);return {data:{claims:{
      iss:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",aud:"authenticated",role:"authenticated",
      is_anonymous:false,sub:canonicalId,session_id:sessionId,exp:now/1000+60}},error:null};},
    getUser:async()=>({data:{user:{id:canonicalId,is_anonymous:false,role:"authenticated",
      email_confirmed_at:new Date(now-60_000).toISOString()}},error:null}),
    lookupSession:async(s,u)=>{assert.equal(s,sessionId);assert.equal(u,canonicalId);return {active:true,privileged:false,createdAtMs:now-5000};}
  };
  const claims={iss:issuer,aud:"zertainity-staging",uid:"linked-firebase",sub:"linked-firebase",
    email_verified:true,auth_time:now/1000-5,iat:now/1000-1,exp:now/1000+60,
    firebase:{sign_in_provider:"google.com"}};
  const firebase={app:{options:{projectId:"zertainity-staging"}},
    verifyIdToken:async(token,revoked)=>{assert.equal(token,input.firebaseToken);assert.equal(revoked,true);return claims;},
    revokeRefreshTokens:async uid=>{calls.push(uid);}};
  const consumeApprovedIntent=async(binding,t)=>{
    assert.equal(t,now);
    if(used || binding.state!==input.state || binding.browserBinding!==input.browserBinding ||
       binding.action!=="revoke-all-firebase-sessions" || binding.canonicalId!==canonicalId ||
       binding.canonicalSessionId!==sessionId || binding.issuer!==issuer || binding.subject!=="linked-firebase")return null;
    used=true;
    return {startedAtMs:now-1000,expiresAtMs:now+60_000};
  };
  return {deps:{supabase,firebase,consumeApprovedIntent},claims,calls};
}
test("fresh dual proof and approved single-use intent target only the verified Firebase UID",async()=>{
  const {deps,calls}=fixture();
  assert.equal(await revokeLinkedFirebaseSessions({...input,subject:"forged-user"},deps,now),"revocation-requested");
  assert.deepEqual(calls,["linked-firebase"]);
  assert.equal(await revokeLinkedFirebaseSessions(input,deps,now),"denied");
  assert.deepEqual(calls,["linked-firebase"]);
});
test("cross-account, wrong browser and wrong project do not revoke",async()=>{
  for(const kind of ["subject","browser","project","issuer","unlinked"]){
    const {deps,claims,calls}=fixture();
    if(kind==="subject"){claims.sub="different-account";claims.uid=claims.sub;}
    if(kind==="project")deps.firebase.app.options.projectId="production";
    if(kind==="issuer")claims.iss="https://securetoken.google.com/other";
    if(kind==="unlinked")deps.consumeApprovedIntent=async()=>null;
    const data=kind==="browser"?{...input,browserBinding:"c".repeat(64)}:input;
    assert.equal(await revokeLinkedFirebaseSessions(data,deps,now),"denied");
    assert.deepEqual(calls,[]);
  }
});
test("stale, revoked, unverified or privileged proofs are denied",async()=>{
  for(const kind of ["stale","revoked","unverified","privileged","disabled"]){
    const {deps,claims,calls}=fixture();
    if(kind==="stale")claims.auth_time=now/1000-301;
    if(kind==="revoked")deps.firebase.verifyIdToken=async()=>{throw Error("revoked");};
    if(kind==="unverified")claims.email_verified=false;
    if(kind==="privileged"||kind==="disabled")deps.supabase.lookupSession=async()=>({active:kind!=="disabled",privileged:kind==="privileged",createdAtMs:now-5000});
    assert.equal(await revokeLinkedFirebaseSessions(input,deps,now),"denied");
    assert.deepEqual(calls,[]);
  }
});
test("missing confirmation, malformed input, expired or invalid intent deny",async()=>{
  for(const data of [null,{...input,state:"x"},{...input,confirmation:"one-device"},{...input,firebaseToken:[]}]){
    const {deps,calls}=fixture();
    assert.equal(await revokeLinkedFirebaseSessions(data,deps,now),"denied");assert.deepEqual(calls,[]);
  }
  for(const stored of [{startedAtMs:now-10_000,expiresAtMs:now},{startedAtMs:now+1000,expiresAtMs:now+2000},
    {startedAtMs:now-10_000,expiresAtMs:now+300_001}]){
    const {deps,calls}=fixture();deps.consumeApprovedIntent=async()=>stored;
    assert.equal(await revokeLinkedFirebaseSessions(input,deps,now),"denied");assert.deepEqual(calls,[]);
  }
});
test("simultaneous requests consume only one intent",async()=>{
  const {deps,calls}=fixture();
  const results=await Promise.all([revokeLinkedFirebaseSessions(input,deps,now),revokeLinkedFirebaseSessions(input,deps,now)]);
  assert.deepEqual(results.sort(),["denied","revocation-requested"]);assert.deepEqual(calls,["linked-firebase"]);
});
test("ambiguous provider failure is reported without raw errors or automatic replay",async()=>{
  const {deps,calls}=fixture();
  deps.firebase.revokeRefreshTokens=async uid=>{calls.push(uid);throw Error("private provider error");};
  assert.equal(await revokeLinkedFirebaseSessions(input,deps,now),"indeterminate");
  assert.equal(await revokeLinkedFirebaseSessions(input,deps,now),"denied");
  assert.deepEqual(calls,["linked-firebase"]);
});
