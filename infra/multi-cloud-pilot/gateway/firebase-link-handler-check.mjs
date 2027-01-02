import test from "node:test";
import assert from "node:assert/strict";
import {createFirebaseLinkHandler} from "./firebase-link-handler.ts";
const origin="https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
const legacy="synthetic.legacy.token", external="synthetic.firebase.token";
const canonical="00000000-0000-4000-8000-000000000201", session="00000000-0000-4000-8000-000000000301";
const issuer="https://ukkqhhwsshbathamszbi.supabase.co/auth/v1", fbIssuer="https://securetoken.google.com/zertainity-staging";
const proof={canonicalId:canonical,sessionId:session,issuer,authenticatedAtMs:1_800_000_000_000-1000};
function fixture(){
  let now=1_800_000_000_000, row=null, legacyChecks=0;const writes=[],events=[];
  const options={challenges:{
    async create(state,binding,provider,canonical_id,session_id){events.push("create");row={state,binding,provider,canonical_id,session_id,started_at:new Date(now),expires_at:new Date(now+300_000)};return true;},
    async consume(state,binding){events.push("consume");if(!row||row.state!==state||row.binding!==binding)return [];const old=row;row=null;return [old];},
  },verifyLegacy:async token=>{legacyChecks++;return token===legacy?proof:null;},
  firebaseAdmin:{verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);assert.equal(token,external);return {iss:fbIssuer,aud:"zertainity-staging",uid:"synthetic-f",sub:"synthetic-f",email_verified:true,auth_time:now/1000,iat:now/1000,exp:now/1000+300,firebase:{sign_in_provider:"password"}}}},
  writeApprovedLink:async l=>{writes.push(l);return true;},
  allowRequest:async op=>{events.push(op);return true;},now:()=>now};
  return {options,writes,events,advance:ms=>now+=ms,checks:()=>legacyChecks,handler:createFirebaseLinkHandler(options)};
}
function request(path,data={},headers={},method="POST",host=origin){
  return new Request(host+path,{method,headers:{origin,"content-type":"application/json",authorization:"Bearer "+legacy,...headers},...(method==="GET"?{}:{body:JSON.stringify(data)})});
}
async function start(f){
  const res=await f.handler(request("/link/firebase/start"));assert.equal(res.status,200);
  const data=await res.json(),cookie=res.headers.get("set-cookie");assert.match(data.state,/^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(data).sort(),["state","status"]);assert.match(cookie,/; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Strict$/);
  assert.ok(!cookie.includes("Domain="));return {state:data.state,cookie:cookie.split(";")[0]};
}
const complete=(f,c,body={state:c.state,firebaseToken:external},headers={})=>f.handler(request("/link/firebase/complete",body,{cookie:c.cookie,...headers}));
test("same-origin fresh dual proof links once, cookie expires and no identity or token is returned",async()=>{
  const f=fixture(),c=await start(f);const r=await complete(f,c);
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:"linked"});assert.match(r.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal(r.headers.get("cache-control"),"no-store");assert.deepEqual(f.writes,[{provider:"firebase",issuer:fbIssuer,subject:"synthetic-f",canonicalId:canonical,sessionId:session}]);
  assert.equal(f.checks(),3);assert.equal((await complete(f,c)).status,403);assert.equal(f.writes.length,1);
});
test("foreign or missing origin, cross-site fetch, wrong host, query or GET cannot create a challenge",async()=>{
  const f=fixture();
  for(const req of [request("/link/firebase/start",{}, {origin:"https://evil.invalid"}),request("/link/firebase/start",{}, {origin:"null"}),
    request("/link/firebase/start",{}, {"sec-fetch-site":"cross-site"}),request("/link/firebase/start",{}, {},"GET"),
    request("/link/firebase/start",{}, {},"POST","https://evil.invalid"),request("/link/firebase/start?token=bad")]){
    assert.ok([403,404].includes((await f.handler(req)).status));
  }
  const noOrigin=request("/link/firebase/start");noOrigin.headers.delete("origin");assert.equal((await f.handler(noOrigin)).status,403);
  assert.equal(f.events.length,0);
});
test("rate limits and limiter failure deny before legacy or database work",async()=>{
  const f=fixture();f.options.allowRequest=async()=>false;
  assert.equal((await f.handler(request("/link/firebase/start"))).status,429);
  f.options.allowRequest=async()=>{throw Error("rate service unavailable")};
  assert.equal((await f.handler(request("/link/firebase/start"))).status,403);
  assert.equal(f.checks(),0);assert.equal(f.events.length,0);
});
test("body shape, content type and size are checked; no canonical ID can be supplied",async()=>{
  const f=fixture();
  for(const req of [request("/link/firebase/start",{canonicalId:canonical}),request("/link/firebase/start",{},{"content-type":"text/plain"}),
    request("/link/firebase/start",{},{"content-encoding":"gzip"}),request("/link/firebase/start",{x:"a".repeat(18001)})]){
    assert.equal((await f.handler(req)).status,403);
  }
  assert.equal(f.checks(),0);
});
test("wrong or duplicate browser binding and injected fields never write",async()=>{
  const f=fixture(),c=await start(f);
  assert.equal((await complete(f,c,undefined,{cookie:c.cookie+"; "+c.cookie})).status,403);
  assert.equal((await complete(f,c,{state:c.state,firebaseToken:external,canonicalId:canonical})).status,403);
  assert.equal((await complete(f,c,undefined,{cookie:"__Host-zertainity-firebase-link="+"b".repeat(64)})).status,403);
  assert.equal(f.writes.length,0);
});
test("expired, revoked, mismatched session and pre-challenge Firebase proof never link",async()=>{
  for(const kind of ["expired","revoked","changed-session","pre-challenge"]){
    const f=fixture(),c=await start(f);
    if(kind==="expired")f.advance(300001);
    if(kind==="revoked")f.options.firebaseAdmin.verifyIdToken=async()=>{throw Error("revoked");};
    if(kind==="changed-session")f.options.verifyLegacy=async()=>({...proof,sessionId:canonical});
    if(kind==="pre-challenge"){const original=f.options.firebaseAdmin.verifyIdToken;f.options.firebaseAdmin.verifyIdToken=async(...args)=>({...await original(...args),auth_time:proof.authenticatedAtMs/1000});}
    assert.equal((await complete(f,c)).status,403);assert.equal(f.writes.length,0);
  }
});
test("legacy revocation after Firebase proof blocks atomic write; database approval denial fails closed",async()=>{
  const f=fixture(),c=await start(f);let calls=0;
  f.options.verifyLegacy=async()=>++calls===1?proof:null;
  assert.equal((await complete(f,c)).status,403);assert.equal(f.writes.length,0);
  const g=fixture(),d=await start(g);g.options.writeApprovedLink=async()=>false;
  assert.equal((await complete(g,d)).status,403);assert.equal((await complete(g,d)).status,403);
});
test("an unknown database write outcome is unconfirmed, not a definitive denial or retry",async()=>{
  const f=fixture(),c=await start(f);f.options.writeApprovedLink=async()=>{throw Error("connection lost after possible commit");};
  const r=await complete(f,c);assert.equal(r.status,503);assert.deepEqual(await r.json(),{status:"unconfirmed"});assert.equal((await complete(f,c)).status,403);
});
