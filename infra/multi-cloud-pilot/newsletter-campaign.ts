// Isolated campaign adapter: no production route, sender, or subscriber import.
import type { Connect } from "./gateway/database.ts";
import { deriveNewsletterUnsubscribeToken } from "./newsletter-consent.ts";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
const FIXTURE=/^[a-z0-9][a-z0-9._+-]{0,100}@example\.invalid$/;
type Content={subject:string;text:string};
type Job={job_id:string;generation:string;email:string;unsubscribe_hash:string};
type Outcome={status:"sent";emailId:string}|{status:"not-sent"|"unknown"};
type Result="idle"|"denied"|"sent"|"failed"|"uncertain";
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const digest=async(s:string)=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
export async function campaignContentHash(content:Content):Promise<string|null>{
 if(!content||typeof content.subject!=="string"||typeof content.text!=="string"||
    !content.subject.startsWith("Zertainity: ")||content.subject.length>100||Array.from(content.subject).some(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127)||
    !content.text.trim()||content.text.length>6000||content.text.includes("\x00"))return null;
 return digest(JSON.stringify([content.subject,content.text]));
}
function validJob(j:Job):boolean{
 return !!j&&typeof j.job_id==="string"&&UUID.test(j.job_id)&&typeof j.generation==="string"&&UUID.test(j.generation)&&
  typeof j.email==="string"&&FIXTURE.test(j.email)&&typeof j.unsubscribe_hash==="string"&&HEX.test(j.unsubscribe_hash);
}
export function createNewsletterCampaignStore(connect:Connect){
 async function query(sql:string,args:string[]){const c=connect();try{await c.connect();return (await c.query(sql,args)).rows;}finally{await c.end().catch(()=>undefined);}}
 return{
  enqueue:async(campaignId:string,email:string)=>{
   if(!UUID.test(campaignId)||!FIXTURE.test(email))return false;
   const r=await query("select zertainity_newsletter_pilot.enqueue_campaign($1::uuid,$2::text) as ok",[campaignId,email]);return r.length===1&&r[0]?.ok===true;
  },
  claim:async(campaignId:string,hash:string,lease:string):Promise<Job|null>=>{
   if(!UUID.test(campaignId)||!HEX.test(hash)||!UUID.test(lease))return null;
   const r=await query("select * from zertainity_newsletter_pilot.claim_campaign($1::uuid,$2::text,$3::uuid)",[campaignId,hash,lease]);
   const j=r[0] as Job;return r.length===1&&validJob(j)?j:null;
  },
  authorize:async(jobId:string,campaignId:string,hash:string,lease:string,unsubscribeHash:string)=>{
   if(!UUID.test(jobId)||!UUID.test(campaignId)||!HEX.test(hash)||!UUID.test(lease)||!HEX.test(unsubscribeHash))return false;
   const r=await query("select zertainity_newsletter_pilot.authorize_campaign($1::uuid,$2::uuid,$3::text,$4::uuid,$5::text) as ok",[jobId,campaignId,hash,lease,unsubscribeHash]);return r.length===1&&r[0]?.ok===true;
  },
  finish:async(jobId:string,lease:string,outcome:Outcome):Promise<Result>=>{
   if(!UUID.test(jobId)||!UUID.test(lease)||!outcome)return "uncertain";
   if(outcome.status==="sent"&&!UUID.test(outcome.emailId))return "uncertain";
   const r=await query("select zertainity_newsletter_pilot.finish_campaign($1::uuid,$2::uuid,$3::text,nullif($4::text,'')::uuid) as state",[jobId,lease,outcome.status,outcome.status==="sent"?outcome.emailId:""]);
   const s=r[0]?.state;return r.length===1&&(s==="sent"||s==="failed"||s==="uncertain")?s:"uncertain";
  }
 };
}
type Store=Pick<ReturnType<typeof createNewsletterCampaignStore>,"claim"|"authorize"|"finish">;
type Sink=(message:{email:string;subject:string;text:string;unsubscribeToken:string;idempotencyKey:string})=>Promise<Outcome>;
// Exactly one synthetic message, immutable reviewed content (server-provisioned
// digest), current confirmed consent generation and one-use authorization.
// The sink is an isolated test double only. No automatic retry, no raw logging.
export async function dispatchOneCampaign(input:{campaignId:string;content:Content;approvedHash:string},store:Store,key:Uint8Array,sink:Sink):Promise<Result>{
 try{
  if(!input||!UUID.test(input.campaignId)||!HEX.test(input.approvedHash)||!(key instanceof Uint8Array)||key.byteLength!==32)return "denied";
  // Snapshot trusted reviewed content before any asynchronous boundary.
  const content={subject:input.content?.subject,text:input.content?.text};
  const campaignId=input.campaignId,approvedHash=input.approvedHash;
  const hash=await campaignContentHash(content);if(!hash||hash!==approvedHash)return "denied";
  const lease=crypto.randomUUID(),job=await store.claim(campaignId,hash,lease);
  if(!job)return "idle";
  if(!validJob(job))return "uncertain";
  const unsubscribeToken=await deriveNewsletterUnsubscribeToken(key,job.generation);
  const unsubscribeHash=await digest("zertainity-newsletter-staging:unsubscribe:"+unsubscribeToken);
  if(unsubscribeHash!==job.unsubscribe_hash)return "denied";
  if(await store.authorize(job.job_id,campaignId,hash,lease,unsubscribeHash)!==true)return "denied";
  let outcome:Outcome;
  try{outcome=await sink({email:job.email,subject:content.subject,text:content.text,unsubscribeToken,idempotencyKey:"zertainity-staging-campaign-"+job.job_id});}
  catch{outcome={status:"unknown"};}
  if(outcome?.status==="sent"&&typeof outcome.emailId==="string"&&UUID.test(outcome.emailId))return await store.finish(job.job_id,lease,outcome);
  return await store.finish(job.job_id,lease,{status:outcome?.status==="not-sent"?"not-sent":"unknown"});
 }catch{return "uncertain";}
}
