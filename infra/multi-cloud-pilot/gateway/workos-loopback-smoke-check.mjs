import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createLoopbackAttempt,verifyLoopbackExchange,runLoopbackServer } from './workos-loopback-smoke.mjs';
const client='client_01MASPQZ98FNZNXQ5S989QH13M',issuer='https://api.workos.com/user_management/'+client;
const config={confirm:client,userId:'user_synthetic',email:'johanmanoj2009+zertainity-workos-p33-012345abcdef@gmail.com',publishableKey:'sb_publishable_'+'a'.repeat(32)};
const now=1_800_000_000_000,host='127.0.0.1:53682',origin='http://'+host;
const fixture={user:{id:config.userId,email:config.email,email_verified:true},access_token:'private-fixture-token',refresh_token:'private-fixture-refresh'};
const claims={iss:issuer,client_id:client,sub:config.userId,sid:'session_synthetic',auth_time:now/1000,iat:now/1000,exp:now/1000+60};
const handle=(a,path,override={})=>a.handle({method:'GET',host,path,...override});
function flow(time=()=>now){
  const a=createLoopbackAttempt(config,{clock:time});
  const p=new URL(a.launchUrl).pathname;
  const start=handle(a,p),u=new URL(start.location);
  const callback='/callback?'+new URLSearchParams({state:u.searchParams.get('state'),code:'synthetic-code'});
  return {a,p,start,u,callback};
}
function deps(overrides={}){
  const calls=[];
  const fetcher=async(url,opt)=>{
    calls.push([url,opt]);assert.equal(opt.redirect,'manual');assert.ok(!opt.signal.aborted);
    if(calls.length===1){
      assert.equal(url,'https://api.workos.com/user_management/authenticate');
      const body=JSON.parse(opt.body);assert.equal(body.client_id,client);assert.equal(body.code,'synthetic-code');assert.ok(!('client_secret' in body));
      return overrides.exchange??Response.json(fixture);
    }
    assert.equal(url,'https://ukkqhhwsshbathamszbi.supabase.co/rest/v1/rpc/zertainity_staging_auth_status');
    assert.equal(opt.headers.apikey,config.publishableKey);
    if(calls.length===2){assert.equal(opt.headers.authorization,'Bearer '+fixture.access_token);return overrides.status??Response.json({provider:'workos',linked:false,canonical_id:null});}
    if(calls.length===3)assert.equal(opt.headers.authorization,'Bearer invalid-token');
    if(calls.length===4)assert.equal(opt.headers.authorization,undefined);
    return new Response(null,{status:overrides.negative??401});
  };
  const verifyJWT=async(token,trust)=>{assert.equal(token,fixture.access_token);assert.equal(trust.issuer,issuer);assert.equal(trust.jwksUrl,'https://api.workos.com/sso/jwks/'+client);assert.deepEqual(trust.algorithms,['RS256']);return overrides.claims??claims;};
  return {calls,fetcher,verifyJWT,clock:()=>now+500};
}
test('fixed loopback host, fixture-only authorization, one-time launch and callback',()=>{
  for(const bad of [{...config,confirm:'production'},{...config,email:'johanmanoj2009@gmail.com'},{...config,publishableKey:'service-role'}])assert.throws(()=>createLoopbackAttempt(bad));
  const {a,p,u,callback}=flow();
  assert.equal(u.origin,'https://api.workos.com');assert.equal(u.searchParams.get('redirect_uri'),origin+'/callback');assert.equal(u.searchParams.get('max_age'),'0');assert.equal(u.searchParams.get('prompt'),'login');
  assert.equal(handle(a,p).kind,'denied');
  assert.equal(handle(a,callback,{host:'evil.invalid'}).kind,'denied');
  assert.equal(handle(a,callback,{method:'POST'}).kind,'denied');
  assert.equal(handle(a,callback+'&state=other').kind,'denied');
  assert.equal(handle(a,'/alternate/..'+callback).kind,'denied');
  assert.equal(handle(a,callback.replace('state=','wrong=')).kind,'denied');
  const proof=handle(a,callback);
  assert.equal(proof.kind,'exchange');
  assert.equal(createHash('sha256').update(proof.attempt.verifier).digest('base64url'),u.searchParams.get('code_challenge'));
  assert.equal(handle(a,callback).kind,'denied');assert.equal(handle(a,'/done').kind,'done');
});
test('expired launch or callback and OAuth errors do not exchange',()=>{
  let time=now;const a=createLoopbackAttempt(config,{clock:()=>time});time+=300_001;
  assert.equal(handle(a,new URL(a.launchUrl).pathname).kind,'denied');
  time=now;const f=flow(()=>time);time+=300_001;assert.equal(handle(f.a,f.callback).kind,'denied');
  const g=flow();assert.equal(handle(g.a,g.callback.replace('code=synthetic-code','error=access_denied')).kind,'aborted');assert.equal(handle(g.a,g.callback).kind,'denied');
});
test('same synthetic user, cryptographic verifier contract, isolated RPC and both negative controls',async()=>{
  const f=flow(),p=handle(f.a,f.callback),d=deps();
  const r=await verifyLoopbackExchange(config,p.attempt,p.code,d);assert.equal(r.passed,true);assert.ok(Object.values(r.flags).every(Boolean));assert.equal(d.calls.length,4);
  assert.ok(!JSON.stringify(r).includes('private-fixture'));
});
test('different user, unverified email, impersonation, failed signature and stale token never reach RPC',async()=>{
  const f=flow(),p=handle(f.a,f.callback);
  for(const o of [{exchange:Response.json({...fixture,user:{...fixture.user,id:'user_other'}})},{exchange:Response.json({...fixture,user:{...fixture.user,email_verified:false}})},
    {exchange:Response.json({...fixture,impersonator:{}})},{claims:{...claims,sub:'user_other'}},{claims:{...claims,auth_time:now/1000-2}},{claims:{...claims,exp:now/1000}}]){
    const d=deps(o);const r=await verifyLoopbackExchange(config,p.attempt,p.code,d);assert.equal(r.passed,false);assert.equal(d.calls.length,1);
  }
  const d=deps();const r=await verifyLoopbackExchange(config,p.attempt,p.code,{...d,verifyJWT:async()=>{throw Error('private signature error')}});assert.equal(r.passed,false);assert.equal(d.calls.length,1);assert.ok(!JSON.stringify(r).includes('private signature'));
});
test('redirect, oversized payload and incorrect status fail closed',async()=>{
  const f=flow(),p=handle(f.a,f.callback);
  for(const o of [{exchange:new Response(null,{status:307,headers:{location:'https://example.invalid'}})},{exchange:Response.json({...fixture,extra:'x'.repeat(128*1024)})},{status:Response.json({provider:'workos',linked:true,canonical_id:'unexpected'})},{negative:500}]){
    const d=deps(o);const r=await verifyLoopbackExchange(config,p.attempt,p.code,d);assert.equal(r.passed,false);assert.ok(d.calls.length<=4);
  }
});
test('aborted attempts never contact provider',async()=>{
  const f=flow(),p=handle(f.a,f.callback),d=deps(),c=new AbortController();c.abort();
  assert.equal((await verifyLoopbackExchange(config,p.attempt,p.code,{...d,signal:c.signal})).passed,false);assert.equal(d.calls.length,0);
});
test('actual local listener redirects callback without exposing code or private response',async()=>{
  let browser;
  const d=deps(),p=runLoopbackServer(config,{...d,timeoutMs:5000,onLaunch:url=>{
    browser=(async()=>{
      const start=await fetch(url,{redirect:'manual'});assert.equal(start.status,303);
      const state=new URL(start.headers.get('location')).searchParams.get('state');
      const cb=origin+'/callback?'+new URLSearchParams({state,code:'synthetic-code'});
      const response=await fetch(cb,{redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/done');assert.equal(response.headers.get('referrer-policy'),'no-referrer');
      const done=await fetch(origin+'/done');assert.equal(done.status,200);const body=await done.text();assert.ok(!body.includes('synthetic-code'));assert.match(body,/wait for the final result/);
    })();
  }});
  const r=await p;await browser;assert.equal(r.passed,true);assert.equal(d.calls.length,4);
});
