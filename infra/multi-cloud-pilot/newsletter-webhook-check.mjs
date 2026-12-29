import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createNewsletterWebhook,parseStagingResendSigningKey,createNewsletterDeliveryStore } from "./newsletter-webhook.ts";
const key=Buffer.alloc(32,17), now=1798542000000, time=String(now/1000), id="msg_synthetic123";
const url="https://zertainity-auth-pilot.johanmanoj2009.workers.dev/webhooks/newsletter/resend";
const data={email_id:"00000000-0000-4000-8000-000000001801",from:"Zertainity Updates <newsletter@zertainity.in>",to:["fixture@example.invalid"]};
const event={type:"email.bounced",data:{...data,bounce:{type:"Permanent"}}};
const raw=JSON.stringify(event);
function req(body=raw,{signature,ts=time,eventId=id,origin=url,method="POST",headers={}}={}){
 const mac=signature??"v1,"+createHmac("sha256",key).update(eventId+"."+ts+"."+body).digest("base64");
 return new Request(origin,{method,headers:{"content-type":"application/json","svix-id":eventId,"svix-timestamp":ts,"svix-signature":mac,...headers},...(method==="GET"?{}:{body})});
}
function fixture(result="applied"){const calls=[];return {calls,handler:createNewsletterWebhook({signingKey:key,now:()=>now,apply:async e=>{calls.push(e);return result;}})};}
test("valid signature over raw body forwards only exact suppression metadata",async()=>{
 const f=fixture();assert.equal((await f.handler(req())).status,204);
 assert.deepEqual(f.calls,[{eventId:id,emailId:data.email_id,email:"fixture@example.invalid",reason:"hard-bounce"}]);
 const g=fixture();assert.equal((await g.handler(req(JSON.stringify({type:"email.complained",data})))).status,204);
 assert.equal(g.calls[0].reason,"complaint");
});
test("wrong signature, tampering, unsupported version and expired timestamp never write",async()=>{
 const f=fixture();const mac=createHmac("sha256",key).update(id+"."+time+"."+raw).digest("base64");
 for(const r of [req(raw+" ",{signature:"v1,"+mac}),req(raw,{signature:"v2,"+mac}),req(raw,{signature:"v1,"+Buffer.alloc(32).toString("base64")}),req(raw,{ts:String(now/1000-301)}),req(raw,{ts:String(now/1000+301)})]){
  assert.equal((await f.handler(r)).status,400);
 }
 assert.equal(f.calls.length,0);
});
test("signed nonpermanent bounce, nonnewsletter sender and wrong recipient are ignored",async()=>{
 const f=fixture();
 for(const e of [{...event,data:{...event.data,bounce:{type:"Transient"}}},{...event,data:{...event.data,from:"noreply@zertainity.in"}},
   {...event,data:{...event.data,to:["someone@real.example"]}},{...event,data:{...event.data,to:["fixture@example.invalid","second@example.invalid"]}}]){
  assert.equal((await f.handler(req(JSON.stringify(e)))).status,204);
 }
 assert.equal(f.calls.length,0);
});
test("durable duplicate succeeds but unknown send and storage denial retry",async()=>{
 for(const [result,status] of [["duplicate",204],["unknown",503],["denied",503]]){
   const f=fixture(result);assert.equal((await f.handler(req())).status,status);assert.equal(f.calls.length,1);
 }
});
test("origin, method, oversized body and malformed signing key reject",async()=>{
 const f=fixture();assert.equal((await f.handler(req(raw,{origin:"https://other.invalid/webhooks/newsletter/resend"}))).status,404);
 assert.equal((await f.handler(req(raw,{method:"GET"}))).status,405);
 assert.equal((await f.handler(req("a".repeat(65537)))).status,400);
 assert.equal(f.calls.length,0);
 assert.deepEqual(Buffer.from(parseStagingResendSigningKey("whsec_"+key.toString("base64"))),key);
 assert.throws(()=>parseStagingResendSigningKey("whsec_invalid"));
});

test("delivery store uses fixed parameterized statements and closes connections",async()=>{
 const calls=[];
 const store=createNewsletterDeliveryStore(()=>({connect:async()=>calls.push("connect"),
  query:async(sql,args)=>{calls.push({sql,args});return {rows:[{result:sql.includes("record_delivery")?true:"applied"}]};},
  end:async()=>calls.push("end")}));
 assert.equal(await store.record(data.email_id,"fixture@example.invalid","00000000-0000-4000-8000-000000001802"),true);
 assert.equal(await store.apply({eventId:id,emailId:data.email_id,email:"fixture@example.invalid",reason:"complaint"}),"applied");
 assert.equal(calls[1].sql.includes("fixture@example.invalid"),false);
 assert.deepEqual(calls[4].args,[id,data.email_id,"fixture@example.invalid","complaint"]);
 assert.deepEqual([calls[2],calls[5]],["end","end"]);
 assert.equal(await store.record(data.email_id,"real@somewhere.test",data.email_id),false);
 assert.equal(calls.length,6);
});
