import test from "node:test";
import assert from "node:assert/strict";
import {createWorkosSessionIntentStore,startWorkosSessionIntent} from "./workos-session-intent-store.ts";
const now=1_800_000_000_000;
const canonicalId="b5c7cbab-b73d-4475-af3e-15f706efd66a",canonicalSessionId="b5c7cbab-b73d-4475-af3e-15f706efd66b";
const issuer="https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M",subject="user_synthetic";
const intent={canonicalId,canonicalSessionId,issuer,subject,state:"a".repeat(64),browserBinding:"b".repeat(64),action:"revoke-one-workos-session",sessionId:"session_synthetic"};
test("WorkOS database calls hash both secrets and bind exact selected session",async()=>{
 const calls=[];let closed=0;
 const store=createWorkosSessionIntentStore(()=>({connect:async()=>{},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{ok:true}]};},end:async()=>{closed++;}}));
 assert.equal(await store.create(intent),true);assert.equal(await store.consumeIntent(intent),true);
 assert.deepEqual(calls[0].args,calls[1].args);assert.notEqual(calls[0].args[0],intent.state);assert.notEqual(calls[0].args[1],intent.browserBinding);
 assert.deepEqual(calls[0].args.slice(2),[intent.action,canonicalId,canonicalSessionId,issuer,subject,intent.sessionId]);
 assert.equal(await store.create({...intent,sessionId:"foreign"}),false);assert.equal(closed,2);
});
test("intent issuance requires exact linked subject, live session and affirmative confirmation",async()=>{
 const proof={legacy:{issuer:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",canonicalId,sessionId:canonicalSessionId,authenticatedAtMs:now-1000},workos:{provider:"workos",issuer,subject,authenticatedAtMs:now-1000}};
 const api={environmentId:"environment_01MASPQZ3XWE4EX7V6N3VR5ETR",list:async()=>[{id:intent.sessionId,expiresAt:new Date(now+10000).toISOString()}]};
 let n=0;const store={checkLink:async b=>b.subject===subject,create:async i=>{n++;assert.equal(i.sessionId,intent.sessionId);assert.equal(i.subject,subject);return true;}};
 assert.equal(await startWorkosSessionIntent(proof,api,store,{sessionId:"session_other",confirmation:"one-workos-session"},now),null);
 assert.equal(await startWorkosSessionIntent(proof,api,store,{sessionId:intent.sessionId,confirmation:"all"},now),null);
 const result=await startWorkosSessionIntent(proof,api,store,{sessionId:intent.sessionId,confirmation:"one-workos-session"},now);
 assert.match(result.state,/^[a-f0-9]{64}$/);assert.match(result.browserBinding,/^[a-f0-9]{64}$/);assert.equal(n,1);
});

test("WorkOS session listing gate passes the exact live canonical session, not a sessionless subject lookup",async()=>{
 const calls=[];const store=createWorkosSessionIntentStore(()=>({connect:async()=>{},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{ok:true}]};},end:async()=>{}}));
 assert.equal(await store.checkLink({canonicalId,canonicalSessionId,issuer,subject}),true);
 assert.deepEqual(calls[0].args,[canonicalId,canonicalSessionId,issuer,subject]);assert.match(calls[0].sql,/workos_session_link_allowed\(\$1::uuid,\$2::uuid,\$3::text,\$4::text\)/);
 assert.equal(await store.checkLink({canonicalId,canonicalSessionId:"",issuer,subject}),false);assert.equal(calls.length,1);
});
