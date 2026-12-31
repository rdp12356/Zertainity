// Isolated server-only composition boundary. Do not import into client bundles.
// The platform secret binding is injected; this module cannot read process.env,
// provision credentials, fetch secrets by caller-supplied names, or persist them.
import {PROVIDERS} from './email-providers.mjs';
// Optional OAuth client-credentials exchange, with no default fetch. Tokens
// stay in this reader's memory, never in a database or application response.
function createSendPulseTokenReader(transport){
 const valid=v=>typeof v==='string'&&/^[A-Za-z0-9._~+\\/-]{1,1024}={0,2}$/.test(v);
 let current=null;
 async function exchange(clientId,clientSecret){
  const controller=new AbortController();
  let timer;
  try{
   const started=Date.now();
   const task=(async()=>{
    const response=await transport('https://api.sendpulse.com/oauth/access_token',{
     method:'POST',redirect:'manual',signal:controller.signal,
     headers:{'Content-Type':'application/json','Accept':'application/json'},
     body:JSON.stringify({grant_type:'client_credentials',client_id:clientId,client_secret:clientSecret})
    });
    if(response.status!==200||!response.body)return null;
    const reader=response.body.getReader();
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let raw='',size=0;
    try{
     for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>8192)return null;
      raw+=decoder.decode(value,{stream:true});
     }
     raw+=decoder.decode();
    }finally{void reader.cancel().catch(()=>undefined);}
    const data=JSON.parse(raw);
    if(!valid(data.access_token)||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||
     !Number.isSafeInteger(data.expires_in)||data.expires_in<=60||data.expires_in>3600)return null;
    const expiresAt=started+data.expires_in*1000;
    return Date.now()<expiresAt-30000?{key:data.access_token,expiresAt}:null;
   })();
   const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},5000);});
   return await Promise.race([task,timeout]);
  }catch{return null;}finally{clearTimeout(timer);}
 }
 return async(clientId,clientSecret)=>{
  if(!valid(clientId)||!valid(clientSecret))return null;
  const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
   new TextEncoder().encode(JSON.stringify([clientId,clientSecret])))),x=>x.toString(16).padStart(2,'0')).join('');
  if(current?.fingerprint!==fingerprint)current={fingerprint,token:null,pending:null};
  const entry=current;
  if(entry.token&&Date.now()<entry.token.expiresAt-30000)return {key:entry.token.key};
  if(!entry.pending){
   entry.pending=exchange(clientId,clientSecret).then(token=>{entry.token=token;return token;}).finally(()=>{entry.pending=null;});
  }
  const token=await entry.pending;
  // Concurrent rotation invalidates an already-running exchange.
  return current===entry&&token?{key:token.key}:null;
 };
}

export function createStagingEmailSecretReader({mode,getSecret,sendPulseOAuthTransport}={}){
 if(mode!=='isolated-fixture-only'||typeof getSecret!=='function')throw new Error('isolated secret binding required');
 const oauth=typeof sendPulseOAuthTransport==='function'?createSendPulseTokenReader(sendPulseOAuthTransport):null;
 const safeRead=async name=>{const v=await getSecret(name);return typeof v==='string'&&v.length>0&&v.length<=1026?v:null;};
 return async(provider,kind)=>{
  const p=PROVIDERS.find(item=>item.id===provider);
  if(!p||!['transactional','newsletter'].includes(kind)||(kind==='newsletter'&&!p.newsletter)||(kind==='transactional'&&p.newsletterOnly))return null;
  const prefix='ZERTAINITY_STAGING_EMAIL_'+p.id.toUpperCase()+'_'+kind.toUpperCase();
  try{
   const key=await safeRead(prefix+'_KEY');
   if(!key&&p.id==='sendpulse'&&oauth){
    const clientId=await safeRead(prefix+'_CLIENT_ID'),clientSecret=await safeRead(prefix+'_CLIENT_SECRET');
    return await oauth(clientId,clientSecret);
   }
   if(!key)return null;
   if(p.id==='mailjet'){const secret=await safeRead(prefix+'_SECRET');return secret?{key,secret}:null;}
   if(p.id==='mailgun'){
    const domain=await safeRead(prefix+'_DOMAIN'),region=await safeRead(prefix+'_REGION');
    if(!['zertainity.in','mail.zertainity.in','staging-mail.zertainity.in'].includes(domain)||!['us','eu'].includes(region))return null;
    return {key,domain,region};
   }
   if(p.id==='loops'){const template=await safeRead(prefix+'_TEMPLATE');return template&&/^[a-z0-9]{16,64}$/.test(template)?{key,template}:null;}
   if(p.id==='onesignal'){const appId=await safeRead(prefix+'_APP_ID');return appId&&/^[0-9a-f-]{36}$/i.test(appId)?{key,appId}:null;}
   return {key};
  }catch{return null;}
 };
}
// Use a separately authenticated, server-only monitor connection. Output is
// an allowlisted aggregate; additional database columns never reach admin UI.
export async function readEmailAdminStatus({mode,store}={}){
 if(mode!=='isolated-fixture-only'||typeof store?.monitor!=='function')return {status:'unavailable',providers:[]};
 try{
  const rows=await store.monitor();
  if(!Array.isArray(rows)||rows.length!==PROVIDERS.length)throw Error('invalid rows');
  const seen=new Set(),providers=[];
  const num=v=>{if(typeof v==='string'&&!/^[0-9]+$/.test(v))throw Error('invalid count');if(typeof v!=='string'&&typeof v!=='number')throw Error('invalid count');const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw Error('invalid count');return n;};
  for(const row of rows){
   const p=PROVIDERS.find(x=>x.id===row.provider);
   if(!p||seen.has(p.id)||typeof row.available!=='boolean')throw Error('invalid provider');
   seen.add(p.id);
   const hourCap=num(row.hour_cap),dayCap=num(row.day_cap),monthCap=num(row.month_cap);
   if(hourCap<1||hourCap>p.hour||dayCap<1||dayCap>p.day||monthCap<1||monthCap>p.month)throw Error('invalid cap');
   const hourUsed=num(row.hour_used),dayUsed=num(row.day_used),monthUsed=num(row.month_used);
   const remaining=Math.max(0,Math.min(hourCap-hourUsed,dayCap-dayUsed,monthCap-monthUsed));
   const contactCap=row.contact_cap===null?null:num(row.contact_cap),contactsUsed=num(row.contacts_used);
   if((p.contacts&&(!contactCap||contactCap>p.contacts))||(!p.contacts&&contactCap!==null))throw Error('invalid contact cap');
   providers.push({contactCap,contactsUsed,newContactsRemaining:contactCap===null?null:Math.max(0,contactCap-contactsUsed),provider:p.id,available:row.available&&remaining>0,newsletter:p.newsletter,transactional:!p.newsletterOnly,hourUsed,dayUsed,monthUsed,hourCap,dayCap,monthCap,remaining,
    accepted:num(row.accepted),rejected:num(row.rejected),uncertain:num(row.uncertain)});
  }
  return {status:'ok',providers};
 }catch{return {status:'unavailable',providers:[]};}
}
