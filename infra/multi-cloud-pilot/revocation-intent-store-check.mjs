import test from "node:test";
import assert from "node:assert/strict";
import {createRevocationIntentStore,startFirebaseRevocationIntent} from "./revocation-intent-store.ts";
const now=1_800_000_000_000;
const uid="b5c7cbab-b73d-4475-af3e-15f706efd66a",sid="b5c7cbab-b73d-4475-af3e-15f706efd66b";
const b={state:"a".repeat(64),browserBinding:"b".repeat(64),action:"revoke-all-firebase-sessions",canonicalId:uid,canonicalSessionId:sid,
issuer:"https://securetoken.google.com/zertainity-staging",subject:"synthetic-firebase"};
function db(rows){const calls=[];let closed=0;const api=createRevocationIntentStore(()=>({connect:async()=>{},query:async(sql,args)=>{calls.push({sql,args});return {rows};},end:async()=>{closed++;}}));return {api,calls,closed:()=>closed};}
test("create and consume use domain-separated hashes and parameterized exact binding",async()=>{
 const a=db([{ok:true}]);assert.equal(await a.api.create(b),true);const c=db([{started_at:new Date(now-1000),expires_at:new Date(now+1000)}]);
 assert.deepEqual(await c.api.consumeApprovedIntent(b,now),{startedAtMs:now-1000,expiresAtMs:now+1000});
 assert.deepEqual(a.calls[0].args,c.calls[0].args);
 assert.notEqual(a.calls[0].args[0],b.state);assert.notEqual(a.calls[0].args[1],b.browserBinding);
 assert.deepEqual(a.calls[0].args.slice(2),[b.action,uid,sid,b.issuer,b.subject]);assert.equal(a.closed(),1);assert.equal(c.closed(),1);
});
test("invalid state, issuer or malformed rows cannot create/consume an intent",async()=>{
 const d=db([]);assert.equal(await d.api.create({...b,issuer:"https://other.invalid"}),false);assert.equal(await d.api.consumeApprovedIntent({...b,state:["a".repeat(64)]},now),null);assert.equal(d.calls.length,0);
 for(const rows of [[],[{started_at:"invalid",expires_at:new Date(now+1000)}],[{started_at:new Date(now-1000),expires_at:new Date(now)}],[{started_at:new Date(now),expires_at:new Date(now+300001)}]])assert.equal(await db(rows).api.consumeApprovedIntent(b,now),null);
});
test("only fresh independently verified canonical and Firebase identities can mint intent",async()=>{
 const legacy={getClaims:async()=>({data:{claims:{iss:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",aud:"authenticated",role:"authenticated",is_anonymous:false,sub:uid,session_id:sid,exp:now/1000+60}},error:null}),
 getUser:async()=>({data:{user:{id:uid,is_anonymous:false,role:"authenticated",email_confirmed_at:new Date(now-1000).toISOString()}},error:null}),lookupSession:async()=>({active:true,privileged:false,createdAtMs:now-1000})};
 const firebase={app:{options:{projectId:"zertainity-staging"}},verifyIdToken:async(_token,revoked)=>{assert.equal(revoked,true);return {iss:b.issuer,aud:"zertainity-staging",sub:b.subject,uid:b.subject,email_verified:true,auth_time:now/1000-1,iat:now/1000-1,exp:now/1000+60,firebase:{sign_in_provider:"password"}};}};
 const input={confirmation:"all-firebase-sessions",canonicalToken:"synthetic",firebaseToken:"synthetic"};
 let n=0;const store={create:async intent=>{n++;assert.equal(intent.canonicalId,uid);assert.equal(intent.subject,b.subject);assert.equal(intent.canonicalSessionId,sid);return true;}};
 const result=await startFirebaseRevocationIntent(store,legacy,firebase,input,now);
 assert.match(result.state,/^[a-f0-9]{64}$/);assert.match(result.browserBinding,/^[a-f0-9]{64}$/);assert.notEqual(result.state,result.browserBinding);
 assert.equal(await startFirebaseRevocationIntent(store,legacy,{...firebase,app:{options:{projectId:"production"}}},input,now),null);
 assert.equal(await startFirebaseRevocationIntent(store,legacy,{...firebase,verifyIdToken:async()=>{throw Error("revoked");}},input,now),null);assert.equal(n,1);
});
