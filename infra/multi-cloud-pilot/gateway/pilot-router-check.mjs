import {test} from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.ts";
import {createPilotRouter,PILOT_ORIGIN} from "./pilot-router.ts";
const now=1_800_000_000_000;
const gate={environment:"staging",approvedAtMs:now-1000,expiresAtMs:now+60000,native:true,firebase:true,workos:true,disconnect:true,overview:true};
const canonical="00000000-0000-4000-8000-000000000001",session="00000000-0000-4000-8000-000000000002";
const proof={canonicalId:canonical,sessionId:session,issuer:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",authenticatedAtMs:now-1000};
function request(path,opts={}){
  return new Request(PILOT_ORIGIN+path,{method:"POST",headers:{origin:PILOT_ORIGIN,authorization:"Bearer aaa.bbb.ccc","content-type":"application/json","sec-fetch-site":"same-origin"},body:"{}",...opts});
}
function fixture(overrides={}){
  const calls=[];
  const common={verifyLegacy:async()=>{calls.push("verify");return proof;},allowRequest:async()=>{calls.push("rate");return true;},now:()=>now};
  const link={...common,challenges:{create:async()=>{calls.push("challenge");return true;},consume:async()=>[]},writeApprovedLink:async()=>{throw Error("unexpected write");}};
  const deps={gate:async()=>{calls.push("gate");return gate;},allowIngress:async()=>{calls.push("ingress");return true;},databaseProbe:async()=>{calls.push("db");return true;},
    firebase:{...link,firebaseAdmin:{verifyIdToken:async()=>{throw Error("unexpected verifier");}}},
    workos:{...link,config:{},verifyJWT:async()=>null},disconnect:{...common,disconnect:async()=>true},
    overview:{...common,read:async()=>[{provider:"supabase",state:"linked"},{provider:"firebase",state:"approved"},{provider:"workos",state:"not-linked"}]},
    now:()=>now,...overrides};
  return {calls,route:createPilotRouter(deps)};
}
test("deployed entry remains dark for every method and host",async()=>{
 for(const path of ["/","/link/firebase/start","/link/workos/complete","/workos/callback","/security/overview"]){
  const r=await worker.fetch(request(path));
  assert.equal(r.status,404);assert.match(r.headers.get("cache-control"),/no-store/);
  assert.equal(r.headers.get("x-robots-tag"),"noindex, nofollow");
 }
});
test("reject unknown routes, production origins, preflight, spoofed origin and bearer before any dependency",async()=>{
 const {route,calls}=fixture();
 for(const r of [request("/link/firebase/start?x=1"),request("/link/firebase/start",{method:"GET",body:null}),
 request("/link/workos/start",{method:"OPTIONS",body:null}),request("/link/firebase/start",{headers:{origin:"https://zertainity.in"}}),
 request("/security/overview"),request("/link/firebase/start",{headers:{origin:PILOT_ORIGIN}}),
 new Request("https://zertainity.in/link/firebase/start",{method:"POST"})]){
   assert.equal((await route(r)).status,404);
 }
 assert.deepEqual(calls,[]);
});
test("no admission on missing, expired, future, production or too-long release evidence",async()=>{
 for(const v of [null,{...gate,expiresAtMs:now},{...gate,approvedAtMs:now+1},{...gate,environment:"production"},{...gate,expiresAtMs:now+901000},{...gate,native:false},{...gate,firebase:false}]){
  const {route,calls}=fixture({gate:async()=>v});
  assert.equal((await route(request("/link/firebase/start"))).status,404);
  assert.deepEqual(calls,["ingress"]);
 }
});
test("edge denial precedes gate and database; failed database probe fails closed",async()=>{
 for(const ingress of [async()=>false,async()=>{throw Error("edge unavailable");}]){
  const {route,calls}=fixture({allowIngress:ingress});
  assert.equal((await route(request("/link/firebase/start"))).status,404);assert.deepEqual(calls,[]);
 }
 const {route,calls}=fixture({databaseProbe:async()=>false});
 assert.equal((await route(request("/link/firebase/start"))).status,404);assert.deepEqual(calls,["ingress","gate"]);
});
test("successful synthetic fixture actually reaches Firebase start and independent native proof",async()=>{
 const {route,calls}=fixture();const r=await route(request("/link/firebase/start"));
 assert.equal(r.status,200);assert.equal((await r.json()).status,"challenge");
 assert.match(r.headers.get("set-cookie"),/HttpOnly/);assert.deepEqual(calls,["ingress","gate","db","rate","verify","challenge"]);
});
test("WorkOS callback only when approved, never accesses database or reflects callback code",async()=>{
 const path="/workos/callback?code=fixture-code&state="+"a".repeat(64);
 const {route,calls}=fixture();const r=await route(new Request(PILOT_ORIGIN+path));
 assert.equal(r.status,200);assert.match(r.headers.get("content-security-policy"),/default-src 'none'/);
 assert.ok(!(await r.text()).includes("fixture-code"));assert.deepEqual(calls,["ingress","gate"]);
 const off=fixture({gate:async()=>({...gate,workos:false})});assert.equal((await off.route(new Request(PILOT_ORIGIN+path))).status,404);
});
test("security overview only returns the three public-safe provider states",async()=>{
 const {route}=fixture();const r=await route(request("/security/overview",{body:null}));
 assert.equal(r.status,200);assert.equal((await r.json()).providers.length,3);
});
test("disconnect requires explicit release flag and fresh native proof",async()=>{
 const off=fixture({gate:async()=>({...gate,disconnect:false})});
 assert.equal((await off.route(request("/link/firebase/disconnect",{body:JSON.stringify({confirm:"disconnect-provider"})}))).status,404);
 const {route}=fixture();const r=await route(request("/link/firebase/disconnect",{body:JSON.stringify({confirm:"disconnect-provider"})}));
 assert.equal(r.status,200);assert.equal((await r.json()).status,"disconnected");
});
