import {test} from "node:test";
import assert from "node:assert/strict";
import {runStagingGateway} from "./runtime.ts";
import {PILOT_ORIGIN} from "./pilot-router.ts";
const start=()=>new Request(PILOT_ORIGIN+"/link/firebase/start",{method:"POST",headers:{origin:PILOT_ORIGIN,authorization:"Bearer aaa.bbb.ccc","content-type":"application/json"},body:"{}"});
function fixture(){
 const calls=[];
 const runtime={
   connectGateway:()=>({connect:async()=>{calls.push("connect");},query:async()=>({rows:[{role:"postgres"}]}),end:async()=>{calls.push("close");}}),
   connectSettings:()=>{throw Error("unexpected settings connection");},
   network:"192.0.2.0/24",networkKey:new Uint8Array(32).fill(1),pkceKey:new Uint8Array(32).fill(2),
   publishableKey:"sb_publishable_"+"x".repeat(30),
   ingress:async()=>{calls.push("edge");return true;},edgeCheck:async()=>false,
   release:async()=>({environment:"staging",native:true,firebase:true,workos:true,approvedAtMs:Date.now()-1000,expiresAtMs:Date.now()+30000}),
   firebaseAdmin:{verifyIdToken:async()=>{throw Error("unexpected firebase");}},verifyWorkos:async()=>{throw Error("unexpected WorkOS");}
 };
 return {runtime,calls};
}
test("runtime denies missing key material, role reuse and missing verifier before ingress",async()=>{
 const {runtime,calls}=fixture();
 for(const patch of [{pkceKey:runtime.networkKey},{networkKey:new Uint8Array(32)},{publishableKey:"invalid"},{firebaseAdmin:null},{verifyWorkos:null},{connectSettings:runtime.connectGateway}]){
   assert.equal((await runStagingGateway(start(),{...runtime,...patch})).status,404);
 }
 assert.deepEqual(calls,[]);
});
test("gateway rejects privileged database role and closes connection",async()=>{
 const {runtime,calls}=fixture();
 assert.equal((await runStagingGateway(start(),runtime)).status,404);
 assert.deepEqual(calls,["edge","connect","close"]);
});
test("closed release and unavailable edge limiter do not touch storage",async()=>{
 const {runtime,calls}=fixture();
 for(const patch of [{release:async()=>null},{ingress:async()=>{throw Error("offline");}}])
   assert.equal((await runStagingGateway(start(),{...runtime,...patch})).status,404);
 assert.deepEqual(calls,["edge"]);
});
test("static WorkOS relay goes through staged composition without database calls",async()=>{
 const {runtime,calls}=fixture();
 const r=await runStagingGateway(new Request(PILOT_ORIGIN+"/workos/callback?code=sample&state="+"f".repeat(64)),runtime);
 assert.equal(r.status,200);assert.deepEqual(calls,["edge"]);assert.equal(r.headers.get("cache-control"),"no-store");
});
