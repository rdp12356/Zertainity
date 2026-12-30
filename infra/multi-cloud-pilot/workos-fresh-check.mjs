import test from "node:test";
import assert from "node:assert/strict";
import {buildWorkosReauthentication,exchangeFreshWorkos as exchange} from "./workos-fresh.ts";
const exchangeFreshWorkos=(config,state,binding,code,now,verify,upstream,clock=()=>now)=>exchange(config,state,binding,code,now,verify,upstream,clock);
const now=1_800_000_000_000;
const state="a".repeat(64),binding="b".repeat(64),client="client_01MASPQZ98FNZNXQ5S989QH13M";
const issuer="https://api.workos.com/user_management/"+client;
const config={callback:"https://zertainity-auth-pilot.johanmanoj2009.workers.dev/workos/callback",pkceKey:new Uint8Array(32).fill(42)};
const claims={iss:issuer,client_id:client,sub:"user_synthetic",sid:"session_synthetic",auth_time:now/1000-10,iat:now/1000-1,exp:now/1000+60};
const result={user:{id:claims.sub,email_verified:true},access_token:"synthetic-token",refresh_token:"not-returned"};
const upstream=(r=result)=>async()=>new Response(JSON.stringify(r),{status:200});
const verify=(c=claims)=>async(token,trust)=>{assert.equal(token,result.access_token);assert.equal(trust.clientId,client);assert.equal(trust.issuer,issuer);assert.deepEqual(trust.algorithms,["RS256"]);return c;};
test("WorkOS authorization requests fresh authentication and S256 PKCE without disclosing browser binding",async()=>{
 const u=new URL(await buildWorkosReauthentication(config,state,binding));
 assert.equal(u.origin,"https://api.workos.com");assert.equal(u.searchParams.get("max_age"),"0");assert.equal(u.searchParams.get("state"),state);
 assert.equal(u.searchParams.get("code_challenge_method"),"S256");assert.equal(u.searchParams.get("redirect_uri"),config.callback);
 assert.equal(u.href.includes(binding),false);
 const other=new URL(await buildWorkosReauthentication(config,state,"c".repeat(64)));
 assert.notEqual(u.searchParams.get("code_challenge"),other.searchParams.get("code_challenge"));
});
test("one-time code exchange binds to derived PKCE and verified exact WorkOS identity",async()=>{
 const u=new URL(await buildWorkosReauthentication(config,state,binding));
 const response=await exchangeFreshWorkos(config,state,binding,"synthetic-code",now,verify(),async(url,options)=>{
   assert.equal(url,"https://api.workos.com/user_management/authenticate");assert.equal(options.redirect,"manual");assert.ok(options.signal instanceof AbortSignal);
   const body=JSON.parse(options.body);assert.equal(body.client_id,client);assert.equal(body.code,"synthetic-code");
   const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body.code_verifier))).toString("base64url");
   assert.equal(challenge,u.searchParams.get("code_challenge"));
   return new Response(JSON.stringify(result));
 });
 assert.deepEqual(response,{provider:"workos",issuer,subject:claims.sub,authenticatedAtMs:claims.auth_time*1000});
});
test("wrong issuer/client/user, impersonation, expired or stale claims and unverified email deny",async()=>{
 for(const c of [{...claims,iss:"https://other.invalid"},{...claims,client_id:"client_other"},{...claims,sub:"user_other"},{...claims,auth_time:now/1000-301},{...claims,exp:now/1000},{...claims,act:{}},{...claims,sid:"wrong"}]){
  assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(c),upstream()),null);
 }
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(),upstream({...result,user:{...result.user,email_verified:false}})),null);
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(),upstream({...result,impersonator:{}})),null);
});
test("unapproved callback, failed verification, and network failure deny without fallback",async()=>{
 const bad={...config,callback:"https://other.invalid/workos/callback"};
 assert.equal(await buildWorkosReauthentication(bad,state,binding),null);
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,async()=>{throw Error("signature")},upstream()),null);
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(),async()=>{throw Error("offline")}),null);
});

test("OAuth exchange refuses redirects without invoking JWT verification",async()=>{
 let requests=0,verifications=0;
 const deny=await exchangeFreshWorkos(config,state,binding,"code",now,async()=>{verifications++;return claims;},async(url,options)=>{
  requests++;assert.equal(url,"https://api.workos.com/user_management/authenticate");assert.equal(options.redirect,"manual");
  return new Response(null,{status:307,headers:{location:"https://untrusted.invalid"}});
 });
 assert.equal(deny,null);assert.equal(requests,1);assert.equal(verifications,0);
});

test("freshness is checked at completion including token expiry and clock movement",async()=>{
 for(const t of [now-1,now+15_001,now+60_001]){
   assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(),upstream(),()=>t),null);
 }
 const nearlyStale={...claims,auth_time:now/1000-299};
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(nearlyStale),upstream(),()=>now+2_000),null);
 const expiring={...claims,exp:now/1000+1};
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify(expiring),upstream(),()=>now+1_001),null);
 assert.equal(await exchangeFreshWorkos(config,state,binding,"code",now,verify({...claims,iat:now/1000-0.5}),upstream()),null);
});
test("live default clock is not frozen to the supplied request timestamp",async()=>{
 const past=Date.now()-20_000;
 const c={...claims,auth_time:Math.floor(past/1000)-1,iat:Math.floor(past/1000),exp:Math.floor(Date.now()/1000)+60};
 assert.equal(await exchange(config,state,binding,"code",past,verify(c),upstream()),null);
});
test("oversized exchange body fails before JWT verification",async()=>{
 let verification=0;
 const out=await exchangeFreshWorkos(config,state,binding,"code",now,async()=>{verification++;return claims;},async()=>Response.json({...result,extra:"x".repeat(128*1024)}));
 assert.equal(out,null);assert.equal(verification,0);
});

