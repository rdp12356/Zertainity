import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkosLinkHandler} from './workos-link-handler.ts';
const origin='https://zertainity-auth-pilot.johanmanoj2009.workers.dev';
const client='client_01MASPQZ98FNZNXQ5S989QH13M',issuer='https://api.workos.com/user_management/'+client;
const legacy='synthetic.legacy.token',code='code_synthetic_only';
const canonical='00000000-0000-4000-8000-000000000201',session='00000000-0000-4000-8000-000000000301';
const proof={canonicalId:canonical,sessionId:session,issuer:'https://ukkqhhwsshbathamszbi.supabase.co/auth/v1',authenticatedAtMs:1_800_000_000_000-1000};
function fixture(){
 let now=1_800_000_000_000,row=null,checks=0;const events=[],writes=[],exchanges=[];
 const claims=()=>({iss:issuer,client_id:client,sub:'user_synthetic',sid:'session_synthetic',auth_time:1_800_000_000,iat:now/1000,exp:now/1000+300});
 const deps={config:{callback:origin+'/workos/callback',pkceKey:new Uint8Array(32).fill(21)},challenges:{
   async create(state,binding,provider,canonical_id,session_id){events.push('create');row={state,binding,provider,canonical_id,session_id,started_at:new Date(now),expires_at:new Date(now+300_000)};return true;},
   async consume(state,binding){events.push('consume');if(!row||row.state!==state||row.binding!==binding)return [];const old=row;row=null;return [old];}
 },verifyLegacy:async t=>{checks++;return t===legacy?proof:null;},verifyJWT:async(t,expected)=>{assert.equal(t,'synthetic-access');assert.equal(expected.clientId,client);return claims();},
 upstream:async(url,init)=>{assert.equal(url,'https://api.workos.com/user_management/authenticate');exchanges.push(JSON.parse(init.body));return new Response(JSON.stringify({user:{id:'user_synthetic',email_verified:true},access_token:'synthetic-access',refresh_token:'not-returned'}));},
 writeApprovedLink:async link=>{writes.push(link);return true;},allowRequest:async op=>{events.push(op);return true;},now:()=>now};
 return {deps,events,writes,exchanges,advance:ms=>now+=ms,checks:()=>checks,changeProvider:()=>{row.provider='firebase';},handler:createWorkosLinkHandler(deps),claims};
}
function req(path,body={},h={},method='POST',host=origin){return new Request(host+path,{method,headers:{origin,'content-type':'application/json',authorization:'Bearer '+legacy,...h},...(method==='GET'?{}:{body:JSON.stringify(body)})});}
async function start(f){const r=await f.handler(req('/link/workos/start'));assert.equal(r.status,200);const data=await r.json(),c=r.headers.get('set-cookie');assert.deepEqual(Object.keys(data).sort(),['authorizationUrl','state','status']);assert.match(c,/; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Strict$/);assert.ok(!c.includes('Domain='));return {...data,cookie:c.split(';')[0]};}
function complete(f,c,body={code,state:c.state},headers={}){return f.handler(req('/link/workos/complete',body,{cookie:c.cookie,...headers}));}
test('fresh dual proof, exact PKCE, only one write and cookie cleared',async()=>{
 const f=fixture(),c=await start(f),u=new URL(c.authorizationUrl);assert.equal(u.origin,'https://api.workos.com');assert.equal(u.searchParams.get('prompt'),'login');assert.equal(u.searchParams.get('max_age'),'0');assert.equal(u.searchParams.get('state'),c.state);assert.equal(u.searchParams.get('redirect_uri'),origin+'/workos/callback');assert.ok(!u.href.includes(c.cookie.split('=')[1]));
 const r=await complete(f,c);assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'linked'});assert.match(r.headers.get('set-cookie'),/Max-Age=0/);assert.equal(f.exchanges.length,1);assert.equal(f.exchanges[0].code,code);const ch=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(f.exchanges[0].code_verifier))).toString('base64url');assert.equal(ch,u.searchParams.get('code_challenge'));
 assert.deepEqual(f.writes,[{provider:'workos',issuer,subject:'user_synthetic',canonicalId:canonical,sessionId:session}]);assert.equal(f.checks(),3);assert.equal((await complete(f,c)).status,403);assert.equal(f.exchanges.length,1);assert.equal(f.writes.length,1);
});
test('callback GET only returns a no-store static relay; no reflected secrets, no side effects',async()=>{
 const f=fixture(),state='d'.repeat(64),r=await f.handler(req('/workos/callback?code='+code+'&state='+state,{}, {},'GET'));assert.equal(r.status,200);const html=await r.text();assert.ok(!html.includes(code));assert.ok(!html.includes(state));assert.ok(html.includes('history.replaceState'));assert.ok(html.includes("new BroadcastChannel('zertainity-staging-workos:'+state)"));assert.ok(html.includes("relay.postMessage({type:'zertainity-staging-workos-code',code,state})"));assert.ok(!html.includes("window.opener"));assert.match(r.headers.get('content-security-policy'),/default-src 'none'; script-src 'nonce-[a-f0-9]{48}'/);assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('set-cookie'),null);assert.deepEqual(f.events,[]);assert.deepEqual(f.exchanges,[]);
 for(const p of ['/workos/callback?code=x&state='+state+'&code=y','/workos/callback?code=%3Cscript%3E&state='+state,'/workos/callback?code=x&state=bad','/workos/callback?code=x&state='+state+'&redirect=https://evil.invalid'])assert.equal((await f.handler(req(p,{}, {},'GET'))).status,403);
});
test('only exact origin, POST, bearer and bounded JSON reach challenge creation',async()=>{
 const f=fixture();for(const r of [req('/link/workos/start',{}, {origin:'https://else.invalid'}),req('/link/workos/start',{}, {'sec-fetch-site':'cross-site'}),req('/link/workos/start',{}, {authorization:'Bearer bad'}),req('/link/workos/start',{}, {},'GET'),req('/link/workos/start',{}, {},'POST','https://evil.invalid'),req('/link/workos/start?state=x'),req('/link/workos/start',{x:'x'.repeat(2048)}),req('/link/workos/start',{canonicalId:canonical}),req('/link/workos/start',{}, {'content-type':'text/plain'})])assert.ok([403,404].includes((await f.handler(r)).status));assert.equal(f.checks(),0);assert.ok(!f.events.includes('create'));
});
test('wrong or duplicate cookies, injected fields and wrong provider challenge deny before exchange',async()=>{
 const f=fixture(),c=await start(f);assert.equal((await complete(f,c,undefined,{cookie:c.cookie+'; '+c.cookie})).status,403);assert.equal((await complete(f,c,{state:c.state,code,canonicalId:canonical})).status,403);assert.equal((await complete(f,c,undefined,{cookie:'__Host-zertainity-workos-link='+'b'.repeat(64)})).status,403);f.changeProvider();assert.equal((await complete(f,c)).status,403);assert.equal(f.exchanges.length,0);assert.equal(f.writes.length,0);
});
test('stale or replaced legacy session, and pre-challenge WorkOS authentication deny',async()=>{
 for(const mode of ['expired','other-session','revoked','pre-challenge','unverified','bad-signature']){const f=fixture(),c=await start(f);if(mode==='expired')f.advance(300_001);if(mode==='other-session')f.deps.verifyLegacy=async()=>({...proof,sessionId:canonical});if(mode==='revoked')f.deps.verifyLegacy=async()=>null;if(mode==='pre-challenge')f.deps.verifyJWT=async()=>({...f.claims(),auth_time:proof.authenticatedAtMs/1000});if(mode==='unverified')f.deps.upstream=async()=>new Response(JSON.stringify({user:{id:'user_synthetic',email_verified:false},access_token:'synthetic-access'}));if(mode==='bad-signature')f.deps.verifyJWT=async()=>{throw Error('signature');};assert.equal((await complete(f,c)).status,403);assert.equal(f.writes.length,0);}
});
test('real post-exchange clock allows new iat, denies a delayed exchange or revoked session before write',async()=>{
 const f=fixture(),c=await start(f),up=f.deps.upstream;f.deps.upstream=async(...a)=>{f.advance(1000);return up(...a);};assert.equal((await complete(f,c)).status,200);
 const g=fixture(),d=await start(g),gu=g.deps.upstream;g.deps.upstream=async(...a)=>{g.advance(16_000);return gu(...a);};assert.equal((await complete(g,d)).status,403);assert.equal(g.writes.length,0);
 const h=fixture(),e=await start(h);let calls=0;h.deps.verifyLegacy=async()=>++calls===1?proof:null;assert.equal((await complete(h,e)).status,403);assert.equal(h.writes.length,0);
});
test('rate, upstream and atomic approval denial never retry or write a second link',async()=>{
 const f=fixture();f.deps.allowRequest=async()=>false;assert.equal((await f.handler(req('/link/workos/start'))).status,429);f.deps.allowRequest=async()=>{throw Error('limiter')};assert.equal((await f.handler(req('/link/workos/start'))).status,403);assert.equal(f.checks(),0);
 const g=fixture(),c=await start(g);g.deps.writeApprovedLink=async()=>false;assert.equal((await complete(g,c)).status,403);assert.equal((await complete(g,c)).status,403);assert.equal(g.exchanges.length,1);
});
test('unknown database write outcome is explicitly unconfirmed and challenge cannot be retried',async()=>{
 const f=fixture(),c=await start(f);f.deps.writeApprovedLink=async()=>{throw Error('connection lost after possible commit');};const r=await complete(f,c);assert.equal(r.status,503);assert.deepEqual(await r.json(),{status:'unconfirmed'});assert.equal((await complete(f,c)).status,403);assert.equal(f.exchanges.length,1);
});
