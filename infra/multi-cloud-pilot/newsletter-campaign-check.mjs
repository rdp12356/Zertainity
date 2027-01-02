import test from "node:test";
import assert from "node:assert/strict";
import {campaignContentHash,dispatchOneCampaign,createNewsletterCampaignStore} from "./newsletter-campaign.ts";
import {deriveNewsletterUnsubscribeToken} from "./newsletter-consent.ts";
const campaignId="00000000-0000-4000-8000-000000002601",generation="00000000-0000-4000-8000-000000002602",id="00000000-0000-4000-8000-000000002603",receipt="00000000-0000-4000-8000-000000002604";
const key=new Uint8Array(32).fill(13),content={subject:"Zertainity: staging update",text:"Your future, beyond guesswork. This is a synthetic newsletter."};
const approvedHash=await campaignContentHash(content),token=await deriveNewsletterUnsubscribeToken(key,generation);
const unsubscribe_hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("zertainity-newsletter-staging:unsubscribe:"+token))),x=>x.toString(16).padStart(2,"0")).join("");
const job={job_id:id,generation,email:"synthetic@example.invalid",unsubscribe_hash};
const input={campaignId,content,approvedHash};
test("only one confirmed and authorized fixture receives reviewed immutable content",async()=>{
 let claims=0,authorized=0,finishes=0,sends=0,lease;
 const s={claim:async(c,h,l)=>{assert.equal(c,campaignId);assert.equal(h,approvedHash);lease=l;claims++;return claims===1?job:null;},
 authorize:async(j,c,h,l,u)=>{assert.deepEqual([j,c,h,l,u],[id,campaignId,approvedHash,lease,unsubscribe_hash]);authorized++;return true;},
 finish:async(j,l,result)=>{assert.deepEqual([j,l,result],[id,lease,{status:"sent",emailId:receipt}]);finishes++;return "sent";}};
 const sink=async m=>{sends++;assert.deepEqual(m,{email:job.email,subject:content.subject,text:content.text,unsubscribeToken:token,idempotencyKey:"zertainity-staging-campaign-"+id});return {status:"sent",emailId:receipt};};
 assert.equal(await dispatchOneCampaign(input,s,key,sink),"sent");
 assert.equal(await dispatchOneCampaign(input,s,key,sink),"idle");
 assert.deepEqual([claims,authorized,finishes,sends],[2,1,1,1]);
});
test("content substitution, live recipient, invalid unsubscribe or withdrawn consent never sends",async()=>{
 let sends=0,claims=0;const sink=async()=>{sends++;throw Error("must not send");};
 const store={claim:async()=>{claims++;return job;},authorize:async()=>false,finish:async()=>{throw Error("must not finish");}};
 assert.equal(await dispatchOneCampaign({...input,content:{...content,text:"unreviewed"}},store,key,sink),"denied");
 assert.equal(claims,0);
 assert.equal(await dispatchOneCampaign(input,{...store,claim:async()=>({...job,email:"real@example.com"})},key,sink),"uncertain");
 assert.equal(await dispatchOneCampaign(input,{...store,claim:async()=>({...job,unsubscribe_hash:"0".repeat(64)})},key,sink),"denied");
 assert.equal(await dispatchOneCampaign(input,store,key,sink),"denied");
 assert.equal(sends,0);
 assert.equal(await campaignContentHash({subject:"Zertainity: header\r\nBcc: other",text:"a"}),null);
});
test("ambiguous sink result is recorded once and never automatically retried",async()=>{
 let sends=0,finished;
 const store={claim:async()=>job,authorize:async()=>true,finish:async(_j,_l,r)=>{finished=r;return "uncertain";}};
 assert.equal(await dispatchOneCampaign(input,store,key,async()=>{sends++;throw Error("lost response");}),"uncertain");
 assert.equal(sends,1);assert.deepEqual(finished,{status:"unknown"});
});
test("campaign store parameterizes exact proof and rejects invalid recipients",async()=>{
 const calls=[];let ends=0;
 const s=createNewsletterCampaignStore(()=>({connect:async()=>{},end:async()=>{ends++;},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{ok:true}]};}}));
 assert.equal(await s.enqueue(campaignId,"real@example.com"),false);
 assert.equal(await s.authorize(id,campaignId,approvedHash,generation,unsubscribe_hash),true);
 assert.deepEqual(calls[0].args,[id,campaignId,approvedHash,generation,unsubscribe_hash]);assert.equal(ends,1);
 assert.match(calls[0].sql,/authorize_campaign\(\$1::uuid,\$2::uuid,\$3::text,\$4::uuid,\$5::text\)/);
});
