// Isolated fixture-only confirmation queue. No production sender or API key.
import type {Connect} from './gateway/database.ts';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
const FIXTURE=/^[a-z0-9][a-z0-9._+-]{0,100}@example\.invalid$/;
type Keys={confirm:Uint8Array;unsubscribe:Uint8Array};
type Claim={generation:string;email:string;attempts:number;confirmation_hash:string;unsubscribe_hash:string};
type DeliveryResult={status:'sent';emailId:string}|{status:'not-sent'|'unknown'};
function hex(bytes:Uint8Array){return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
function valid(keys:Keys){return keys.confirm instanceof Uint8Array&&keys.unsubscribe instanceof Uint8Array&&keys.confirm.byteLength===32&&keys.unsubscribe.byteLength===32&&hex(keys.confirm)!==hex(keys.unsubscribe);}
async function token(key:Uint8Array,kind:'confirmation'|'unsubscribe',generation:string){const k=await crypto.subtle.importKey('raw',Uint8Array.from(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode('zertainity-newsletter-'+kind+'-v1:'+generation))));}
async function hash(kind:'confirm'|'unsubscribe',value:string){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('zertainity-newsletter-staging:'+kind+':'+value))));}
export function createConfirmationOutbox(connect:Connect){
  async function query(sql:string,args:string[]){const c=connect();try{await c.connect();return (await c.query(sql,args)).rows;}finally{await c.end().catch(()=>undefined);}}
  return {
    enqueue:async(email:string,generation:string,confirm:string,unsubscribe:string)=>{const r=await query('select zertainity_newsletter_pilot.enqueue_confirmation($1::text,$2::uuid,$3::text,$4::text) as ok',[email,generation,confirm,unsubscribe]);return r.length===1&&r[0]?.ok===true;},
    claim:async(lease:string):Promise<Claim|null>=>{const r=await query('select * from zertainity_newsletter_pilot.claim_confirmation($1::uuid)',[lease]);const c=r[0];return r.length===1&&typeof c.generation==='string'&&UUID.test(c.generation)&&typeof c.email==='string'&&FIXTURE.test(c.email)&&typeof c.attempts==='number'&&Number.isInteger(c.attempts)&&c.attempts>=1&&c.attempts<=3&&typeof c.confirmation_hash==='string'&&HEX.test(c.confirmation_hash)&&typeof c.unsubscribe_hash==='string'&&HEX.test(c.unsubscribe_hash)?{generation:c.generation,email:c.email,attempts:c.attempts,confirmation_hash:c.confirmation_hash,unsubscribe_hash:c.unsubscribe_hash}:null;},
    finish:async(generation:string,lease:string,status:'sent'|'not-sent'|'unknown',emailId:string|null)=>{const r=await query('select zertainity_newsletter_pilot.finish_confirmation($1::uuid,$2::uuid,$3::text,nullif($4::text,\'\')::uuid) as state',[generation,lease,status,emailId??'']);const result=r[0]?.state;return r.length===1&&typeof result==='string'&&['sent','queued','failed','uncertain'].includes(result)?result:'uncertain';},
  };
}
type Store=ReturnType<typeof createConfirmationOutbox>;
export async function queueNewsletterConfirmation(input:{email:string;consent:boolean},store:Store,keys:Keys):Promise<'received'>{
 try{if(input?.consent!==true||typeof input.email!=='string'||!valid(keys))return 'received';const email=input.email.trim().toLowerCase();if(!FIXTURE.test(email))return 'received';const generation=crypto.randomUUID();const confirm=await token(keys.confirm,'confirmation',generation),unsubscribe=await token(keys.unsubscribe,'unsubscribe',generation);await store.enqueue(email,generation,await hash('confirm',confirm),await hash('unsubscribe',unsubscribe));}catch{/* Generic acknowledgement; never log token or recipient. */}return 'received';
}
// One claim max, only a non-deliverable fixture and reviewed test sink. A lost
// response/expired lease requires reconciliation, never blind delivery retry.
export async function dispatchOneConfirmation(store:Store,keys:Keys,sink:(input:{email:string;confirmationToken:string;unsubscribeToken:string;idempotencyKey:string})=>Promise<DeliveryResult>):Promise<string>{
 if(!valid(keys))return 'uncertain';const lease=crypto.randomUUID();
 try{const job=await store.claim(lease);if(!job)return 'idle';if(!FIXTURE.test(job.email)||!UUID.test(job.generation))return 'uncertain';
 const confirmation=await token(keys.confirm,'confirmation',job.generation),unsubscribe=await token(keys.unsubscribe,'unsubscribe',job.generation);
 if(await hash('confirm',confirmation)!==job.confirmation_hash||await hash('unsubscribe',unsubscribe)!==job.unsubscribe_hash)return await store.finish(job.generation,lease,'unknown',null);
 let outcome:DeliveryResult;try{outcome=await sink({email:job.email,confirmationToken:confirmation,unsubscribeToken:unsubscribe,idempotencyKey:'zertainity-staging-confirmation-'+job.generation});}catch{outcome={status:'unknown'};}
 if(outcome?.status==='sent'&&typeof outcome.emailId==='string'&&UUID.test(outcome.emailId))return await store.finish(job.generation,lease,'sent',outcome.emailId);
 return await store.finish(job.generation,lease,outcome?.status==='not-sent'?'not-sent':'unknown',null);
 }catch{return 'uncertain';}
}
