// Isolated staging read-only provider check; never sends mail or modifies account.
import {pathToFileURL} from 'node:url';
const base='https://mailtrap.io/api/accounts';
const accountName='Zertainity Support',domainName='zertainity.in';
const safeId=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?String(v):typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)?v:null;
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9._~+\\/-]{16,1024}={0,2}$/.test(v);
const complianceStates=new Set(['approved','compliant','verified','allowed','under_review','awaiting_questionnaire','awaiting_card_verification','demo_exhausted','rejected','blocked','pending','pending_cc','initial','exhausted']);
export async function mailtrapPreflight({key,transport}={}){
 const state=(auth,account='unchecked',domain='unchecked',dns=false,compliance='unchecked')=>({auth,account,domain,dns,compliance});
 if(!valid(key)||typeof transport!=='function')return state('missing-or-invalid');
 const read=async url=>{
  const r=await transport(url,{method:'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(r.status!==200||!r.body){if(r.body)await r.body.cancel().catch(()=>undefined);return {status:r.status};}
  const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let raw='',size=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;if(size>131072)return {status:0};
    raw+=decoder.decode(value,{stream:true});
   }
   raw+=decoder.decode();
  }finally{void reader.cancel().catch(()=>undefined);}
  return {status:200,data:JSON.parse(raw)};
 };
 try{
  const accounts=await read(base);
  if(accounts.status!==200)return state([401,403].includes(accounts.status)?'rejected-or-scope-restricted':'unavailable');
  if(!Array.isArray(accounts.data))return state('unavailable');
  const matches=accounts.data.filter(a=>a?.name===accountName&&safeId(a.id));
  if(matches.length!==1)return state('verified','not-unique');
  const id=safeId(matches[0].id);
  const domains=await read(base+'/'+id+'/sending_domains');
  if(domains.status!==200)return state('verified','matched',[401,403].includes(domains.status)?'list-scope-restricted':'list-unavailable');
  const list=Array.isArray(domains.data)?domains.data:[domains.data?.sending_domains,domains.data?.domains,domains.data?.data].find(Array.isArray);
  if(!Array.isArray(list))return state('verified','matched','list-format-unrecognized');
  const selected=list.filter(d=>d?.domain_name===domainName&&safeId(d.id));
  if(selected.length!==1)return state('verified','matched','not-found');
  const detail=await read(base+'/'+id+'/sending_domains/'+safeId(selected[0].id));
  if(detail.status!==200)return state('verified','matched',[401,403].includes(detail.status)?'detail-scope-restricted':'detail-unavailable');
  if(detail.data?.domain_name!==domainName)return state('verified','matched','detail-format-unrecognized');
  const compliance=complianceStates.has(detail.data.compliance_status)?detail.data.compliance_status:'unknown';
  return state('verified','matched','record-found',detail.data.dns_verified===true,compliance);
 }catch{return state('unavailable');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await mailtrapPreflight({key:process.env.ZERTAINITY_STAGING_EMAIL_MAILTRAP_TRANSACTIONAL_KEY,transport:fetch});
 console.log(JSON.stringify(result));
 if(result.auth!=='verified'||result.domain!=='record-found'||!result.dns)process.exitCode=1;
}
