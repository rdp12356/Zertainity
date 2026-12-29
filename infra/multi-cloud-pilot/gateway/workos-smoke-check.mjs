import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, timingSafeEqual } from 'node:crypto';
import worker from './workos-smoke.mjs';
const origin='https://zertainity-workos-smoke.johanmanoj2009.workers.dev';
const gate='A'.repeat(43);
const env={EXPIRES_AT:String(Date.now()+600000),GATE_HASH:createHash('sha256').update(gate).digest('base64url'),TEST_USER_ID:'user_synthetic',TEST_EMAIL:'synthetic@example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'};
if(!crypto.subtle.timingSafeEqual)Object.defineProperty(crypto.subtle,'timingSafeEqual',{value:(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b))});
const start=(value=gate,source=origin)=>worker.fetch(new Request(origin+'/start',{method:'POST',headers:{origin:source,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({gate:value})}),env);
const extractAuthUrl=async res=>new URL((await res.text()).match(/href="([^"]+)"/)[1].replace(/&amp;/g,'&'));
const callback=async(res,override={})=>{
  const location=await extractAuthUrl(res);const state=location.searchParams.get('state');
  const cookies=res.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  return worker.fetch(new Request(origin+'/callback?'+new URLSearchParams({state,code:'test-code',...override}),{headers:{cookie:cookies}}),env);
};
test('wrong origin, bad gate, callback without cookies denied',async()=>{
  assert.equal((await start(gate,'https://other.invalid')).status,403);
  assert.equal((await worker.fetch(new Request(origin),{...env,EXPIRES_AT:'0'})).status,403);
  assert.equal((await start('B'.repeat(43))).status,403);
  assert.equal((await worker.fetch(new Request(origin+'/callback?code=x&state=x'),env)).status,403);
});
test('PKCE and mismatch fail closed without token exchange',async()=>{
  const r=await start(),url=await extractAuthUrl(r.clone());
  assert.equal(r.status,200);assert.equal(url.origin,'https://api.workos.com');
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  const verifier=r.headers.getSetCookie().find(x=>x.startsWith('__Host-workos-smoke-verifier=')).split(';')[0].split('=')[1];
  assert.equal(createHash('sha256').update(verifier).digest('base64url'),url.searchParams.get('code_challenge'));
  assert.equal((await callback(r,{state:'Z'.repeat(43)})).status,403);
});
test('live flow forwards only the signed synthetic token and shows flags',async()=>{
  const original=globalThis.fetch;const calls=[];
  globalThis.fetch=async(url,options)=>{
    calls.push([url,options]);
    if(url==='https://api.workos.com/user_management/authenticate')return Response.json({access_token:'mock-signed-token',user:{id:env.TEST_USER_ID,email:env.TEST_EMAIL,email_verified:true}});
    assert.equal(url,'https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status');
    if(options.headers.authorization==='Bearer invalid-token')return new Response(null,{status:401});
    return Response.json({provider:'workos',linked:false,canonical_id:null});
  };
  try{
    const r=await callback(await start());assert.equal(r.status,200);const out=await r.json();
    assert.deepEqual(Object.values(out),Array(6).fill(true));assert.equal(calls.length,3);
    assert.equal(JSON.parse(calls[0][1].body).grant_type,'authorization_code');
    assert.equal('client_secret' in JSON.parse(calls[0][1].body),false);
    assert.equal(calls[1][1].headers.authorization,'Bearer mock-signed-token');
    assert.ok(!JSON.stringify(out).includes('mock-signed-token'));
  }finally{globalThis.fetch=original;}
});
test('different user cannot access the staging RPC',async()=>{
  const original=globalThis.fetch;let n=0;globalThis.fetch=async()=>{n++;return Response.json({access_token:'mock-token',user:{id:'user_unexpected',email:env.TEST_EMAIL,email_verified:true}})};
  try{let r=await callback(await start());assert.equal(r.status,403);assert.equal(n,1)}finally{globalThis.fetch=original;}
});

test('unverified or impersonated synthetic identity cannot access the staging RPC',async()=>{
  const original=globalThis.fetch;
  try{
    for(const override of [{user:{id:env.TEST_USER_ID,email:env.TEST_EMAIL,email_verified:false}},{impersonator:{email:'operator@example.invalid'}}]){
      let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({access_token:'mock-token',user:{id:env.TEST_USER_ID,email:env.TEST_EMAIL,email_verified:true},...override})};
      const r=await callback(await start());assert.equal(r.status,403);assert.equal(calls,1);
    }
  }finally{globalThis.fetch=original;}
});
