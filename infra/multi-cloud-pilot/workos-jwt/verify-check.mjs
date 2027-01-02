import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createStagingWorkosVerifier } from "./verify.mjs";

const client = "client_01MASPQZ98FNZNXQ5S989QH13M";
const trust = {issuer:"https://api.workos.com/user_management/"+client,clientId:client,jwksUrl:"https://api.workos.com/sso/jwks/"+client,algorithms:["RS256"]};
const fixture = await generateKeyPair("RS256");
const rogue = await generateKeyPair("RS256");
const jwk = {...await exportJWK(fixture.publicKey),kid:"test-key",alg:"RS256",use:"sig"};
const verify = createStagingWorkosVerifier(createLocalJWKSet({keys:[jwk]}));
const now = Math.floor(Date.now()/1000);
const claims = {iss:trust.issuer,sub:"user_synthetic",sid:"session_synthetic",client_id:client,auth_time:now-3,iat:now-2,exp:now+60};
const sign = (c=claims,h={alg:"RS256",kid:"test-key"},privateKey=fixture.privateKey)=>new SignJWT(c).setProtectedHeader(h).sign(privateKey);
test("genuine signed synthetic WorkOS-shaped token with no aud is accepted",async()=>{
  assert.deepEqual(await verify(await sign(),trust),claims);
});
test("wrong issuer, application, signature, key id and expiration fail",async()=>{
  for(const c of [{...claims,iss:"https://untrusted.invalid"},{...claims,client_id:"client_wrong"},{...claims,exp:now-1},{...claims,iat:now-360,auth_time:now-361}])
    await assert.rejects(()=>sign(c).then(t=>verify(t,trust)));
  await assert.rejects(()=>sign(claims,undefined,rogue.privateKey).then(t=>verify(t,trust)));
  await assert.rejects(()=>sign(claims,{alg:"RS256",kid:"wrong"}).then(t=>verify(t,trust)));
});
test("missing and malformed claims, impersonation and future authentication reject",async()=>{
  for(const c of [{...claims,sid:undefined},{...claims,auth_time:undefined},{...claims,auth_time:now+60},{...claims,sub:"wrong"},{...claims,act:{}},{...claims,impersonator:{}},{...claims,iat:now-2.5}])
    await assert.rejects(()=>sign(c).then(t=>verify(t,trust)));
});
test("algorithm confusion and attacker-supplied key endpoints reject",async()=>{
  const hs = await new SignJWT(claims).setProtectedHeader({alg:"HS256",kid:"test-key"}).sign(new Uint8Array(32).fill(7));
  await assert.rejects(()=>verify(hs,trust));
  for(const header of [{alg:"RS256",kid:"test-key",jku:"https://untrusted.invalid"},{alg:"RS256",kid:"test-key",jwk},{alg:"RS256"}])
    await assert.rejects(()=>sign(claims,header).then(t=>verify(t,trust)));
  await assert.rejects(()=>sign().then(t=>verify(t,{...trust,jwksUrl:"https://untrusted.invalid"})));
});
test("duplicate signing keys and resolver failure deny",async()=>{
  const ambiguous=createStagingWorkosVerifier(createLocalJWKSet({keys:[jwk,{...await exportJWK(rogue.publicKey),kid:"test-key",alg:"RS256",use:"sig"}]}));
  const token=await sign();
  await assert.rejects(()=>ambiguous(token,trust));
  const unavailable=createStagingWorkosVerifier(async()=>{throw Error("offline");});
  await assert.rejects(()=>unavailable(token,trust));
});

import { exchangeFreshWorkos } from "../workos-fresh.ts";
test("fresh WorkOS exchange accepts only cryptographically verified same-user proof",async()=>{
  const config={callback:"https://zertainity-auth-pilot.johanmanoj2009.workers.dev/workos/callback",pkceKey:new Uint8Array(32).fill(42)};
  const state="a".repeat(64),binding="b".repeat(64);
  const token=await sign();
  const mock=(user,access_token)=>async()=>new Response(JSON.stringify({user,access_token,refresh_token:"never-returned"}));
  const user={id:claims.sub,email_verified:true};
  assert.deepEqual(await exchangeFreshWorkos(config,state,binding,"fixture-code",Date.now(),verify,mock(user,token)),
    {provider:"workos",issuer:trust.issuer,subject:user.id,authenticatedAtMs:claims.auth_time*1000});
  assert.equal(await exchangeFreshWorkos(config,state,binding,"fixture-code",Date.now(),verify,mock({...user,id:"user_other"},token)),null);
  assert.equal(await exchangeFreshWorkos(config,state,binding,"fixture-code",Date.now(),verify,mock(user,await sign(claims,undefined,rogue.privateKey))),null);
});
