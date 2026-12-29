import test from "node:test";
import assert from "node:assert/strict";
import {createWorkosSessionApi,listLinkedWorkosSessions,revokeLinkedWorkosSession} from "./workos-session-actions.ts";
const env="environment_01MASPQZ3XWE4EX7V6N3VR5ETR";
const now=1_800_000_000_000;
const subject="user_synthetic",session="session_synthetic",other="session_other";
const proof={legacy:{issuer:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",canonicalId:"b5c7cbab-b73d-4475-af3e-15f706efd66a",sessionId:"b5c7cbab-b73d-4475-af3e-15f706efd66b",authenticatedAtMs:now-1000},
 workos:{provider:"workos",issuer:"https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M",subject,authenticatedAtMs:now-1000}};
const row={object:"session",id:session,user_id:subject,status:"active",updated_at:new Date(now-100).toISOString(),expires_at:new Date(now+10000).toISOString(),auth_method:"google_oauth",ip_address:"192.0.2.1"};
const input={state:"a".repeat(64),browserBinding:"b".repeat(64),sessionId:session,confirmation:"one-workos-session"};
const list=(data,after=null)=>new Response(JSON.stringify({object:"list",data,list_metadata:{after}}));
const config="sk_example_not_a_real_key";
test("exact authenticated owner receives minimal paginated session summaries",async()=>{
 const calls=[];const api=createWorkosSessionApi(env,config,async(url,options)=>{calls.push([url,options]);return calls.length===1?list([row],other):list([{...row,id:other,impersonator:{email:"fixture@example.test"}}]);});
 assert.deepEqual(await listLinkedWorkosSessions(proof,api,async b=>b.subject===subject,now),[{id:session,updatedAt:row.updated_at,expiresAt:row.expires_at,authMethod:row.auth_method}]);
 assert.equal(new URL(calls[1][0]).searchParams.get("after"),other);assert.ok(calls.every(([url,opts])=>url.startsWith("https://api.workos.com/user_management/users/"+subject+"/sessions?")&&opts.redirect==="manual"&&opts.signal instanceof AbortSignal));
});
test("wrong owner, duplicate, provider error, stale proof and unapproved mapping deny",async()=>{
 for(const rows of [[{...row,user_id:"user_other"}],[row,row]]){
 const api=createWorkosSessionApi(env,config,async()=>list(rows));assert.equal(await listLinkedWorkosSessions(proof,api,async()=>true,now),null);
 }
 const api=createWorkosSessionApi(env,config,async()=>{throw Error("private error");});
 assert.equal(await listLinkedWorkosSessions(proof,api,async()=>true,now),null);
 assert.equal(await listLinkedWorkosSessions(proof,api,async()=>false,now),null);
 assert.equal(await listLinkedWorkosSessions({...proof,workos:{...proof.workos,authenticatedAtMs:now-300001}},api,async()=>true,now),null);
});
test("one exact approved session is revoked; replay/foreign target are denied",async()=>{
 const calls=[];let consumed=false;
 const api=createWorkosSessionApi(env,config,async(url,options)=>{calls.push([url,options]);return options.method==="POST"?new Response(null,{status:204}):list([row]);});
 const consume=async b=>{assert.equal(b.sessionId,session);assert.equal(b.subject,subject);if(consumed)return false;consumed=true;return true;};
 assert.equal(await revokeLinkedWorkosSession(proof,api,consume,{...input,sessionId:other},now),"denied");
 assert.equal(await revokeLinkedWorkosSession(proof,api,consume,input,now),"revocation-requested");
 assert.equal(await revokeLinkedWorkosSession(proof,api,consume,input,now),"denied");
 const posts=calls.filter(([,opts])=>opts.method==="POST");assert.equal(posts.length,1);assert.equal(posts[0][0],"https://api.workos.com/user_management/sessions/revoke");assert.deepEqual(JSON.parse(posts[0][1].body),{session_id:session});
});
test("post failure may be ambiguous; never auto retry or expose upstream error",async()=>{
 let n=0;const api=createWorkosSessionApi(env,config,async(_url,opts)=>{if(opts.method==="POST"){n++;throw Error("private detail");}return list([row]);});
 assert.equal(await revokeLinkedWorkosSession(proof,api,async()=>true,input,now),"indeterminate");assert.equal(n,1);
 assert.throws(()=>createWorkosSessionApi("production",config));
});

test("session summaries are withheld if canonical eligibility changes during remote listing",async()=>{
 const api=createWorkosSessionApi(env,config,async()=>list([row]));let checks=0;
 assert.equal(await listLinkedWorkosSessions(proof,api,async b=>{assert.equal(b.canonicalSessionId,proof.legacy.sessionId);return ++checks===1;},now),null);
 assert.equal(checks,2);
});
test("management API refuses redirects without following them or returning sessions",async()=>{
 let n=0;const api=createWorkosSessionApi(env,config,async(url,options)=>{n++;assert.equal(new URL(url).origin,"https://api.workos.com");assert.equal(options.redirect,"manual");return new Response(null,{status:307,headers:{location:"https://untrusted.invalid/"}});});
 assert.equal(await listLinkedWorkosSessions(proof,api,async()=>true,now),null);assert.equal(n,1);
});
