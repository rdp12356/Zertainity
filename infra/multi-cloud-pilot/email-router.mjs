// This module is not imported by any production or public gateway.
// Dependencies must be injected on an isolated server. No default fetch,
// environment lookup, billing API, account provisioning or secret logging.
import {PROVIDERS,validateEmail,messageDigest,buildProviderRequest,sendPrepared} from './email-providers.mjs';
const hash=async(s)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
export function createEmailRouterStore(connect){
  async function query(sql,args=[]){const c=connect();try{await c.connect();return (await c.query(sql,args)).rows;}finally{await c.end().catch(()=>undefined);}}
  return Object.freeze({
    async reserve(jobId,digest,provider,lease){
      const rows=await query('select zertainity_email_pilot.reserve($1::uuid,$2::text,$3::text,$4::uuid) as decision',[jobId,digest,provider,lease]);
      const d=rows[0]?.decision;return rows.length===1&&['reserved','unavailable','denied'].includes(d)?d:'denied';
    },
    async finish(jobId,provider,lease,status,receiptHash){
      const rows=await query('select zertainity_email_pilot.finish($1::uuid,$2::text,$3::uuid,$4::text,nullif($5::text,\'\')) as ok',[jobId,provider,lease,status,receiptHash??'']);
      return rows.length===1&&rows[0]?.ok===true;
    },
    async monitor(){return query('select * from zertainity_email_pilot.monitor()');},
    async suppress(provider,receiptHash,reason){
      const rows=await query('select zertainity_email_pilot.suppress($1::text,$2::text,$3::text) as ok',[provider,receiptHash,reason]);
      return rows.length===1&&rows[0]?.ok===true;
    }
  });
}
export async function routeEmail(input,options){
  // Presence of secrets never activates a provider. SQL controls approval,
  // quota, exact fixture content, suppression, and one-use reservation.
  if(options?.mode!=='isolated-fixture-only'||typeof options?.readSecret!=='function'||typeof options?.transport!=='function'||!options?.store)return 'denied';
  let m;
  try{m=validateEmail(input);}catch{return 'denied';}
  if(!m)return 'denied';
  try{
    const digest=await messageDigest(m);
    for(const provider of PROVIDERS){
      if((m.kind==='newsletter'&&!provider.newsletter)||(m.kind==='transactional'&&provider.newsletterOnly))continue;
      // Secret source receives static provider and stream only. Never log values.
      let request;
      try{request=buildProviderRequest(provider.id,m,await options.readSecret(provider.id,m.kind));}catch{continue;}
      if(!request)continue;
      const lease=crypto.randomUUID();
      const d=await options.store.reserve(m.jobId,digest,provider.id,lease);
      if(d==='unavailable')continue;
      if(d!=='reserved')return 'denied';
      const outcome=await sendPrepared(provider.id,request,options.transport);
      const receipt=outcome.status==='accepted'?await hash(provider.id+':'+outcome.receipt):null;
      if(await options.store.finish(m.jobId,provider.id,lease,outcome.status,receipt)!==true)return 'uncertain';
      if(outcome.status==='accepted')return 'accepted';
      if(outcome.status!=='rejected')return 'uncertain';
      // Explicit HTTP 401 only; provider auth rejected before acceptance.
      // Reservation is still spent; next provider requires fresh SQL admission.
    }
    return 'unavailable';
  }catch{return 'uncertain';}
}
