// Isolated server-only composition boundary. Do not import into client bundles.
// The platform secret binding is injected; this module cannot read process.env,
// provision credentials, fetch secrets by caller-supplied names, or persist them.
import {PROVIDERS} from './email-providers.mjs';
export function createStagingEmailSecretReader({mode,getSecret}={}){
 if(mode!=='isolated-fixture-only'||typeof getSecret!=='function')throw new Error('isolated secret binding required');
 const safeRead=async name=>{const v=await getSecret(name);return typeof v==='string'&&v.length>0&&v.length<=1026?v:null;};
 return async(provider,kind)=>{
  const p=PROVIDERS.find(item=>item.id===provider);
  if(!p||!['transactional','newsletter'].includes(kind)||(kind==='newsletter'&&!p.newsletter)||(kind==='transactional'&&p.newsletterOnly))return null;
  const prefix='ZERTAINITY_STAGING_EMAIL_'+p.id.toUpperCase()+'_'+kind.toUpperCase();
  try{
   const key=await safeRead(prefix+'_KEY');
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
