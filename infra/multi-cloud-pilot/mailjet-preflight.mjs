// Staging only. No email, DNS mutation, billing, or account modification.
import {pathToFileURL} from 'node:url';
const BASE='https://api.mailjet.com/v3/REST/dns';
const DOMAIN='zertainity.in';
const valid=s=>typeof s==='string'&&/^[A-Za-z0-9]{16,128}$/.test(s);
export async function mailjetPreflight({key,secret,transport}={}){
 const result=(auth,domain='unchecked',spf=false,dkim=false)=>({auth,domain,spf,dkim});
 if(!valid(key)||!valid(secret)||typeof transport!=='function')return result('missing-or-invalid');
 const headers={Authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64'),Accept:'application/json'};
 const get=async(url)=>transport(url,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(8000)});
 const discard=async r=>{if(r.body)await r.body.cancel().catch(()=>undefined);};
 try{
  const auth=await get(BASE+'?Limit=1');
  await discard(auth);
  if(auth.status!==200)return result(auth.status===401||auth.status===403?'rejected':'unavailable');
  const response=await get(BASE+'/'+DOMAIN);
  if(response.status===404){await discard(response);return result('verified','not-found');}
  if(response.status!==200||!response.body){await discard(response);return result('verified','unavailable');}
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,raw='';
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;if(size>16384)return result('verified','unavailable');
    raw+=decoder.decode(value,{stream:true});
   }
   raw+=decoder.decode();
  }finally{void reader.cancel().catch(()=>undefined);}
  const data=JSON.parse(raw);
  if(!Array.isArray(data.Data)||data.Data.length!==1||data.Data[0]?.Domain!==DOMAIN)return result('verified','not-found');
  const row=data.Data[0];
  return result('verified','record-found',row.SPFStatus==='OK',row.DKIMStatus==='OK');
 }catch{return result('unavailable');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const state=await mailjetPreflight({key:process.env.ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_KEY,
  secret:process.env.ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_SECRET,transport:fetch});
 // Only fixed enum/boolean output; never print provider bodies or credentials.
 console.log(JSON.stringify(state));
 if(state.auth!=='verified')process.exitCode=1;
}
